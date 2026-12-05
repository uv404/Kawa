# Airgap mode

Airgap mode is for machines with no internet access. In this mode T3 Code makes no calls to the
internet on its own, and shows no errors or retries because the network is blocked.

## Turn it on

Set `T3CODE_AIRGAP=1` when you build T3 Code. The desktop app, the `t3` server and the web app
built that way are always in airgap mode:

```sh
T3CODE_AIRGAP=1 vp run dist:desktop:win
```

A `t3` server you run yourself also turns airgap mode on when `T3CODE_AIRGAP=1` is set in its
environment at start. The web app follows the build only, so build it with the flag too.

## What changes

- **Updates.** The desktop app never checks for updates. Settings says updates are off in this
  build. Install new versions the way your administrator distributes them.
- **Usage data.** T3 Code sends no [usage data](./telemetry.md) or connection traces, and keeps
  nothing queued to send later.
- **T3 Connect.** The build has no sign-in or relay, so T3 Connect, app.t3.codes and the phone app
  setup are not offered. Browsers on your network can still reach the server directly, as
  [remote access](./remote-access.md) describes.
- **Agent updates and model lists.** T3 Code does not check for new agent versions or download the
  latest model list. It uses the model list that shipped with the build.
- **Usage pricing.** Cost estimates need a price list from the internet, so they show as
  unavailable unless a cached list exists.
- **ACP Registry.** Registry agents cannot be listed or installed.
- **Themes.** Theme search is hidden. Import a theme file instead.
- **Star prompt and app store links.** T3 Code never asks you to star it on GitHub, and Settings
  does not show the phone app's App Store and Google Play links.

Agents still reach their own services. Claude Code needs a route to its API, such as a company
gateway set in its environment.

## Remote environments over SSH

The Windows desktop app carries the Linux x64 runtime for remote environments. When you add a
remote environment over SSH, the app copies that runtime to the remote host and installs it there,
with no download. Other remote hosts, such as Linux arm64 or macOS, need `t3` of the same version
installed by hand: copy it from the offline package, or extract its archive into
`~/.t3/runtime/versions/<version>` on the host. If the runtime is missing, adding the environment
fails right away and says what to install.

## Agent browser

`html_preview` and `plugin_preview` use a headless Chrome that normally downloads on first use. In
airgap mode T3 Code installs it from `chrome-headless-shell-<platform>.zip` in the `tools` folder of
its home (`~/.t3/tools`), or from the folder `T3CODE_CHROME_HEADLESS_SHELL_DIR` names. The offline
package carries the zips. If the zip is missing, the tool says where to copy it.

## Plugins

Plugins without npm dependencies build and install as usual. A plugin whose `package.json` lists
dependencies cannot install, because that needs the npm registry.

Links you select, such as documentation links, still open in your browser.
