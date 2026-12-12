#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- This standalone runner sequences the release scripts.
/**
 * Tonicode airgap: builds the offline transfer package with `T3CODE_AIRGAP=1`.
 * Run it in WSL (Linux runtime), then on Windows (installer, Windows `t3`), with the same `--out`.
 * See docs/operations/06_airgap-transfer.md.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import rootPackageJson from "../package.json" with { type: "json" };
import desktopPackageJson from "../apps/desktop/package.json" with { type: "json" };
import { previewBrowserRelease } from "../apps/server/src/preview/previewBrowserRelease.ts";

function fail(message: string): never {
  console.error(`[airgap-package] ${message}`);
  process.exit(1);
}

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const { values } = NodeUtil.parseArgs({
  options: { out: { type: "string", default: "release-airgap" } },
});
const out = NodePath.resolve(repoRoot, values.out);
const version = desktopPackageJson.version;
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node build runner with no Effect runtime.
const hostPlatform = process.platform;
const isWin = hostPlatform === "win32";
if (!isWin && hostPlatform !== "linux") fail("Run this on Windows or Linux (WSL).");
// shortcut: x64 only, matching the fleet; add --arch when arm64 machines appear.
const arch = "x64";
const platform = isWin ? "win" : "linux";
const resourceKey = `${isWin ? "win32" : "linux"}-${arch}`;
const exe = isWin ? ".exe" : "";
const env = { ...process.env, T3CODE_AIRGAP: "1" };

if (process.versions.node !== rootPackageJson.engines.node) {
  fail(`The t3 executable embeds this Node. Use Node ${rootPackageJson.engines.node}.`);
}

const run = (command: string, args: ReadonlyArray<string>) => {
  console.log(`[airgap-package] $ ${command} ${args.join(" ")}`);
  // `vp` is a .cmd shim on Windows; its arguments here never contain spaces.
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: repoRoot,
    env,
    stdio: "inherit",
    shell: isWin && command === "vp",
  });
  if (result.status !== 0) fail(`${command} ${args.join(" ")} failed.`);
};
const node = (script: string, args: ReadonlyArray<string>) =>
  run(process.execPath, [script, ...args]);

const sha256File = (file: string) =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex");

const runtimeDir = NodePath.join(out, "runtime");
const workDir = NodePath.join(out, ".work");
NodeFS.mkdirSync(runtimeDir, { recursive: true });
NodeFS.rmSync(workDir, { recursive: true, force: true });

// 1. Web client, server bundle (and on Windows the Electron main), all with airgap mode baked in.
run("vp", ["run", ...(isWin ? ["build:desktop"] : ["--filter", "t3", "build"])]);

// 2. The `t3` runtime archive: what web users run, and what SSH and WSL hosts install.
run("cargo", [
  "build",
  "--locked",
  "--release",
  "--manifest-path",
  "native/resource-monitor/Cargo.toml",
]);
const monitorDir = NodePath.join(workDir, "resource-monitor");
NodeFS.mkdirSync(NodePath.join(monitorDir, resourceKey), { recursive: true });
NodeFS.copyFileSync(
  NodePath.join(repoRoot, `native/resource-monitor/target/release/t3-resource-monitor${exe}`),
  NodePath.join(monitorDir, resourceKey, `t3-resource-monitor${exe}`),
);
node("apps/server/scripts/cli.ts", ["build-exe"]);
node("scripts/build-cli-archive.ts", [
  "--platform",
  platform,
  "--arch",
  arch,
  "--version",
  version,
  "--resource-monitor-dir",
  monitorDir,
  "--output-dir",
  runtimeDir,
]);

// 3. Windows installer. It embeds the Linux archive for WSL and for remote environments over SSH.
if (isWin) {
  const linuxArchive = NodePath.join(runtimeDir, `t3-${version}-linux-${arch}.tar.gz`);
  if (!NodeFS.existsSync(linuxArchive)) {
    fail(`${linuxArchive} is missing. Run this script in WSL first with the same --out.`);
  }
  node("scripts/build-desktop-artifact.ts", [
    "--platform",
    "win",
    "--target",
    "nsis",
    "--arch",
    arch,
    "--build-version",
    version,
    "--skip-build",
    "--wsl-runtime",
    linuxArchive,
    "--output-dir",
    NodePath.join(out, "desktop"),
  ]);
}

// 4. Headless Chrome for html_preview and plugin_preview, checked against the pinned hash.
const chrome = previewBrowserRelease(isWin ? "win32" : "linux", arch);
if (chrome === null) fail("No pinned headless Chrome for this platform.");
const chromeDir = NodePath.join(out, "chrome");
const chromeZip = NodePath.join(chromeDir, `chrome-headless-shell-${chrome.platform}.zip`);
if (!NodeFS.existsSync(chromeZip) || sha256File(chromeZip) !== chrome.sha256) {
  console.log(`[airgap-package] downloading ${chrome.url}`);
  const response = await fetch(chrome.url);
  if (!response.ok) fail(`Download failed: ${response.status} ${chrome.url}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (NodeCrypto.createHash("sha256").update(bytes).digest("hex") !== chrome.sha256) {
    fail(`${chrome.url} does not match the pinned SHA-256.`);
  }
  NodeFS.mkdirSync(chromeDir, { recursive: true });
  NodeFS.writeFileSync(chromeZip, bytes);
}

// 5. The checklist travels with the package, and SHA256SUMS lets the inside verify the copy.
NodeFS.rmSync(workDir, { recursive: true, force: true });
NodeFS.copyFileSync(
  NodePath.join(repoRoot, "docs/operations/06_airgap-transfer.md"),
  NodePath.join(out, "README.md"),
);
const files = NodeFS.readdirSync(out, { recursive: true, encoding: "utf8" })
  .map((file) => file.split(NodePath.sep).join("/"))
  .filter((file) => file !== "SHA256SUMS" && NodeFS.statSync(NodePath.join(out, file)).isFile())
  .toSorted();
NodeFS.writeFileSync(
  NodePath.join(out, "SHA256SUMS"),
  files.map((file) => `${sha256File(NodePath.join(out, file))}  ${file}\n`).join(""),
);

const expected = [
  `runtime/t3-${version}-${resourceKey}.${isWin ? "zip" : "tar.gz"}`,
  `chrome/chrome-headless-shell-${chrome.platform}.zip`,
];
const missing = expected.filter((file) => !files.includes(file));
if (isWin && !files.some((file) => file.startsWith("desktop/") && file.endsWith(".exe"))) {
  missing.push("desktop/*.exe");
}
if (missing.length > 0) fail(`The package is missing: ${missing.join(", ")}`);
console.log(`[airgap-package] ${out}: ${files.length} files, listed in SHA256SUMS.`);
