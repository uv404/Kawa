// Spike #32 probe. Runs from server.asar under electron.exe with ELECTRON_RUN_AS_NODE=1, like the packaged server.
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import * as http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { Worker } from "node:worker_threads";

const require = createRequire(import.meta.url);
const work = process.argv[2]; // writable dir outside the asar, e.g. %TEMP%\t3spike\work (may contain spaces)
const only = process.argv[3];
const results = {};
const t = async (name, fn) => {
  if (only && !only.split(",").includes(name)) return;
  const start = performance.now();
  try {
    results[name] = { ok: true, ms: Math.round(performance.now() - start), ...(await fn()) };
  } catch (error) {
    results[name] = { ok: false, error: String(error?.stack ?? error).slice(0, 1200) };
  }
  results[name].ms = Math.round(performance.now() - start);
  console.log(name, JSON.stringify(results[name]));
};

console.log("runtime", JSON.stringify({ node: process.version, electron: process.versions.electron, execPath: process.execPath, dirname: import.meta.dirname, platform: process.platform, arch: process.arch }));

const plugin = path.join(work, "plugins", "quota-meter");
fs.mkdirSync(path.join(plugin, "views"), { recursive: true });
fs.mkdirSync(path.join(plugin, "server"), { recursive: true });
fs.writeFileSync(path.join(plugin, "views", "Meter.tsx"),
  `import { useState } from "react";\nexport default function Meter(){ const [n]=useState(42); return <div className="rounded-lg bg-emerald-500 p-3 text-sm">{n}% left</div>; }\n`);
fs.writeFileSync(path.join(plugin, "server", "index.mjs"),
  `import { parentPort, workerData } from "node:worker_threads";\nparentPort.postMessage({ hello: workerData, cwd: process.cwd(), heap: process.memoryUsage().heapUsed });\n`);

const viewBuild = { entryPoints: [path.join(plugin, "views", "Meter.tsx")], bundle: true, write: false, format: "esm", jsx: "automatic", external: ["react", "react/jsx-runtime"], logLevel: "silent" };

await t("esbuild-native", async () => {
  const esbuild = require("esbuild");
  const out = await esbuild.build(viewBuild);
  const bin = require.resolve("@esbuild/win32-x64/esbuild.exe");
  return { version: esbuild.version, binResolvedTo: bin, bytes: out.outputFiles[0].contents.length };
});

await t("esbuild-wasm", async () => {
  const esbuild = require("esbuild-wasm");
  const out = await esbuild.build(viewBuild);
  return { version: esbuild.version, bytes: out.outputFiles[0].contents.length };
});

// The fix under test: point esbuild at the unpacked exe before its module loads (it reads the env at load).
await t("esbuild-native-fixed", async () => {
  const bin = require.resolve("@esbuild/win32-x64/esbuild.exe").replace(/\.asar([\\/])/, ".asar.unpacked$1");
  process.env.ESBUILD_BINARY_PATH = bin;
  delete require.cache[require.resolve("esbuild")];
  const esbuild = require("esbuild");
  const out = await esbuild.build(viewBuild);
  const again = performance.now();
  await esbuild.build(viewBuild);
  return { version: esbuild.version, bin, bytes: out.outputFiles[0].contents.length, warmBuildMs: Math.round(performance.now() - again) };
});

await t("esbuild-wasm-unpacked", async () => {
  const unpacked = require.resolve("esbuild-wasm").replace(/\.asar([\\/])/, ".asar.unpacked$1");
  const esbuild = require(unpacked);
  const out = await esbuild.build(viewBuild);
  return { version: esbuild.version, from: unpacked, bytes: out.outputFiles[0].contents.length };
});

await t("tailwind-oxide", async () => {
  const { compile } = require("@tailwindcss/node");
  const { Scanner } = require("@tailwindcss/oxide");
  const cssPath = path.join(import.meta.dirname, "..", "..", "web", "src", "index.css");
  const css = fs.readFileSync(cssPath, "utf8");
  const compiler = await compile(css, { base: path.dirname(cssPath), onDependency() {} });
  const scanner = new Scanner({ sources: [{ base: plugin, pattern: "**/*", negated: false }] });
  const candidates = scanner.scan();
  const out = compiler.build(candidates);
  return { oxideAddon: require.resolve("@tailwindcss/oxide-win32-x64-msvc"), candidates: candidates.length, cssBytes: out.length, hasEmerald: out.includes(".bg-emerald-500") };
});

await t("worker-from-asar", async () => {
  const src = path.join(import.meta.dirname, "worker.mjs");
  fs.existsSync(src) || (() => { throw new Error("worker.mjs missing"); })();
  return await runWorker(new Worker(src, { workerData: "asar" }));
});

await t("worker-from-plugin-folder", async () => {
  return await runWorker(new Worker(path.join(plugin, "server", "index.mjs"), { workerData: "plugin", resourceLimits: { maxOldGenerationSizeMb: 64 } }));
});

function runWorker(worker) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("worker timeout")), 10000);
    worker.once("message", (m) => { clearTimeout(timer); worker.terminate(); resolve({ message: m }); });
    worker.once("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

let port;
const server = http.createServer((req, res) => {
  const file = path.join(import.meta.dirname, "client", "index.html");
  res.writeHead(200, { "content-type": "text/html" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
port = server.address().port;
await t("http-serve-from-asar", async () => {
  const body = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  return { port, servedAppShell: body.includes("app shell from server.asar") };
});

async function shoot(executablePath, name) {
  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({ executablePath, headless: true, timeout: 30000 });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const shot = path.join(work, `${name}.png`);
    await page.screenshot({ path: shot });
    return { version: browser.version(), title: await page.title(), screenshot: shot };
  } finally { await browser.close(); }
}
await t("chrome-headless-shell", () => shoot(process.env.SPIKE_CHS, "chs"));
await t("edge", () => shoot(process.env.SPIKE_EDGE ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "edge"));

// npm ci: a plugin folder whose path has a space, like C:\Users\First Last\.t3\plugins\x
const npmDir = path.join(work, "dir with space", "plugins", "dep-plugin");
fs.mkdirSync(npmDir, { recursive: true });
const npmArgs = ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"];
const prepared = process.env.SPIKE_NPM_FIXTURE;
const runNpm = (label, cmd, args, opts) => t(label, () => new Promise((resolve, reject) => {
  fs.rmSync(path.join(npmDir, "node_modules"), { recursive: true, force: true });
  for (const f of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(prepared, f), path.join(npmDir, f));
  let out = "";
  let child;
  try { child = spawn(cmd, args, { cwd: npmDir, env: process.env, windowsHide: true, ...opts }); } catch (e) { return reject(e); }
  child.stdout?.on("data", (d) => (out += d)); child.stderr?.on("data", (d) => (out += d));
  child.on("error", reject);
  child.on("close", (code) => resolve({ code, installed: fs.existsSync(path.join(npmDir, "node_modules", "ms", "package.json")), out: out.trim().slice(-300) }));
}));
if (prepared) {
  const where = spawnSync("where.exe", ["npm.cmd"], { encoding: "utf8" });
  results.whereNpm = where.stdout.trim().split(/\r?\n/);
  console.log("whereNpm", JSON.stringify(results.whereNpm));
  const npmCmd = results.whereNpm[0];
  await runNpm("npm-bare-no-shell", "npm", npmArgs, {});
  await runNpm("npm-cmd-no-shell", npmCmd, npmArgs, {});
  await runNpm("npm-shell-true", "npm", npmArgs, { shell: true });
  await runNpm("npm-cmd-via-cmdexe", process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${npmCmd}" ${npmArgs.join(" ")}`], { windowsVerbatimArguments: true });
  const npmCli = path.join(path.dirname(npmCmd), "node_modules", "npm", "bin", "npm-cli.js");
  await runNpm("npm-cli-js-via-electron-node", process.execPath, [npmCli, ...npmArgs], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
}

server.close();
fs.writeFileSync(path.join(work, "results.json"), JSON.stringify(results, null, 2));
console.log("DONE", Object.entries(results).filter(([, v]) => v && v.ok !== undefined).map(([k, v]) => `${k}=${v.ok}`).join(" "));
process.exit(0);
