# Airgap transfer package

How to build the Tonicode offline package outside the airgap and install it inside. Nothing in the
package needs npm, pnpm, or any other download once it is inside. What airgap mode changes for
users: [airgap.md](../user/airgap.md).

## What the package holds

`scripts/airgap-package.ts` writes one folder (default `release-airgap/`):

| Path                                             | What it is                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------- |
| `desktop/T3-Code-<version>-x64.exe` (+ blockmap) | Windows installer. Carries the Linux runtime for WSL and SSH hosts.       |
| `runtime/t3-<version>-win32-x64.zip`             | The `t3` server for web use on Windows.                                   |
| `runtime/t3-<version>-linux-x64.tar.gz`          | The `t3` server for Linux hosts and WSL.                                  |
| `chrome/chrome-headless-shell-*.zip`             | Headless Chrome for `html_preview` and `plugin_preview` (win64, linux64). |
| `README.md`                                      | This checklist.                                                           |
| `SHA256SUMS`                                     | Hashes of every file above.                                               |

Everything is built with `T3CODE_AIRGAP=1`, x64 only, and unsigned.

## Build on GitHub

Run **Actions → Build Kawa offline package** with the ref and package version you want to build.
The workflow links to a draft release with the verified installer, checksums, and offline TAR.
To publish a stable release, dispatch from the matching `kawa-v<version>` tag with **Publish**
enabled. The final job removes the temporary Linux handoff asset and publishes the release once
both runtime smoke tests pass. For a build that stops before the final job, rerun the failed jobs
or remove its draft release if you no longer need it.

Extract the ZIP from the release TAR and follow the transfer and installation steps below.
Run the offline installation smoke test before distributing the package.

## Local build (outside, Windows x64 with WSL 2)

Needs internet. Use two checkouts of the same commit: one inside WSL, one on Windows (their
`node_modules` differ). Both need Node at the version in the root `package.json` `engines.node`,
`vp i` done, and a Rust toolchain (`cargo`). WSL also needs `patchelf`.

1. In WSL, build the Linux runtime into a folder Windows can see:
   ```sh
   node scripts/airgap-package.ts --out /mnt/c/airgap-package
   ```
2. On Windows, in PowerShell, build the installer and the Windows runtime into the same folder:
   ```powershell
   node scripts/airgap-package.ts --out C:\airgap-package
   ```
   It stops if the Linux runtime from step 1 is missing. The last run rewrites `SHA256SUMS`.
3. Smoke test on a machine with its network unplugged: install the `.exe`, open a project, start a
   Claude Code thread, ask for an `html_preview`, and add a remote environment over SSH to a Linux
   host on the local network.
4. Note the SHA-256 of `SHA256SUMS` itself and send it to the inside through a separate channel.

## Transfer

5. Copy the whole folder to the approved media, following your security office's procedure.
6. Inside, check the copy before installing anything:
   - Linux or WSL: `sha256sum -c SHA256SUMS`
   - PowerShell: compare `Get-FileHash -Algorithm SHA256 <file>` with the line in `SHA256SUMS`.

## Install (inside)

7. **Desktop.** Run `desktop\T3-Code-<version>-x64.exe` on each machine. It is unsigned, so
   SmartScreen asks first: **More info** → **Run anyway**. Updates never check online; repeat this
   step for each new package.
8. **Headless Chrome.** Copy the zip into the `tools` folder of the T3 home on every machine that
   runs a T3 server, before the first `html_preview`:
   - Windows desktop or `t3`: `chrome-headless-shell-win64.zip` → `%USERPROFILE%\.t3\tools\`
   - Linux servers and SSH remote hosts: `chrome-headless-shell-linux64.zip` → `~/.t3/tools/`

   T3 installs it from there on first use and checks it against the pinned hash. To share one copy,
   set `T3CODE_CHROME_HEADLESS_SHELL_DIR` to the folder that holds the zips instead. Linux hosts also
   need Chrome's libraries and fonts; `t3 browser setup` installs them with apt from your internal
   mirror.

9. **`t3` for web use.** Extract the runtime archive for the host and run `t3 serve --lan` from it
   (`t3.exe` on Windows). See [remote access](../user/remote-access.md).
10. **Remote environments over SSH.** Nothing to copy for Linux x64 hosts: the desktop app copies its
    runtime over SSH on first connect. For any other host, extract a matching `t3` archive into
    `~/.t3/runtime/versions/<version>` on it.
11. **Claude Code** is installed and pointed at the company gateway separately; this package does
    not carry it.

## Limits

- Plugins whose `package.json` lists npm dependencies cannot install inside, because installing runs
  `npm ci`. Plugins without dependencies build with the esbuild that ships in `t3`.
- x64 Windows and Linux only. macOS and arm64 need their own build.
