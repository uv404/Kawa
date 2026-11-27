#!/usr/bin/env bash
# Throwaway (#32). On a connected Linux/WSL box: builds t3spike/ to copy to the airgapped Windows machine.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); repo=$(cd "$here/../.." && pwd); out=${1:-$PWD/t3spike}
stage=$(mktemp -d); trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/apps/server/dist/client" "$stage/apps/web/src" "$out/dl" "$out/npmfixture"
cp "$here/stage-package.json" "$stage/package.json"; cp "$here/stage-pnpm-workspace.yaml" "$stage/pnpm-workspace.yaml"
cp "$here/probe.mjs" "$here/worker.mjs" "$stage/apps/server/dist/"; cp "$repo/apps/web/src/index.css" "$stage/apps/web/src/"
echo '<!doctype html><title>spike-shell</title><div>app shell from server.asar</div><script>document.title="spike-shell-js-ran"</script>' > "$stage/apps/server/dist/client/index.html"
(cd "$stage" && vp install --prod)
(cd "$here" && [ -d node_modules ] || npm i --no-save @electron/asar@4)
app="$out/Programs/T3 Code (Beta)"; mkdir -p "$app/resources"
node "$here/pack.mjs" "$stage" "$app/resources/server.asar"
curl -fL -o "$out/dl/electron.zip" https://github.com/electron/electron/releases/download/v44.10.1/electron-v44.10.1-win32-x64.zip
curl -fL -o "$out/dl/chs.zip" https://storage.googleapis.com/chrome-for-testing-public/158.0.8127.88/win64/chrome-headless-shell-win64.zip
echo "e935ea2d4633495b5e9ab7bc66bcd982806329c0ee9ecbafc1ac9596a3b34cdb  $out/dl/chs.zip" | sha256sum -c
(cd "$app" && unzip -q "$out/dl/electron.zip")
chs="$out/home/.t3/tools/chrome-headless-shell/win64/158.0.8127.88"; mkdir -p "$chs"; (cd "$chs" && unzip -q "$out/dl/chs.zip" && mv chrome-headless-shell-win64/* . && rmdir chrome-headless-shell-win64)
echo '{"name":"dep-plugin","version":"1.0.0","private":true,"dependencies":{"ms":"2.1.3"},"devDependencies":{"is-number":"7.0.0"}}' > "$out/npmfixture/package.json"
cp "$here/run.ps1" "$out/"; rm -rf "$out/dl"; echo "Zip $out, unzip anywhere on the target, run run.ps1"
