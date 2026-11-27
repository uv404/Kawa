// Mirrors scripts/build-desktop-artifact.ts packWindowsServerAsar (WINDOWS_SERVER_ASAR_UNPACK_GLOBS + PE .node + ignore globs, x64).
import { createPackageWithOptions } from "@electron/asar";
import * as fs from "node:fs"; import * as path from "node:path";
const [src, out] = process.argv.slice(2);
const unpack = ["**/node_modules/esbuild-wasm/**", /* spike: needed for the wasm fallback */ "**/*.dll", "**/*.exe", "**/*.so", "**/*.so.*", "**/*.dylib"];
for (const e of fs.readdirSync(src, { recursive: true })) {
  if (!e.endsWith(".node")) continue;
  const p = path.join(src, e); if (!fs.statSync(p).isFile()) continue;
  const b = fs.readFileSync(p); if (b[0] !== 0x4d || b[1] !== 0x5a) continue;
  unpack.push(`**/${e.split(path.sep).join("/")}`);
}
const ignore = ["**/node_modules/.bin", "**/node_modules/.bin/**", "**/*.map", "**/node_modules/node-pty/prebuilds/win32-arm64", "**/node_modules/node-pty/prebuilds/win32-arm64/**"];
await createPackageWithOptions(src, out, { dot: true, unpack: `{${unpack.join(",")}}`, globOptions: { cwd: src, ignore } });
console.log("unpack globs:", unpack);
