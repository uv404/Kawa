# How can `plugin_preview` render a view without a screen?

Research for uv404/tonicode#28 (parent #23, decisions in #24). Code references are to `origin/main` at `bf961f8121`.

## Answer

Use the **server-side headless browser behind `preview_*` (`ServerBrowser`, Playwright driving `chrome-headless-shell`)**, pointed at a new web-app route that mounts the real app shell with one plugin view in one placement at a chosen size. Reuse its existing snapshot, console and network capture, and add one injected layout-lint script. On airgapped Windows, put the pinned `chrome-headless-shell` in place when Tonicode is installed, because today it is downloaded from the internet on first use.

**Main risk:** getting the *real app shell* into a headless page that is not the user's window. The page needs (a) the web bundle served over HTTP by the built-in server, (b) a credential for that page's browser context, and (c) a plugin loader (#26) that works in a plain browser page, not only through Electron IPC or a custom protocol. If #26 picks an Electron-only loader, use option B below instead.

## What exists today

Three Chromium hosts in the codebase. Two of them are behind `preview_snapshot` / `preview_act`.

| | A. `html_render` headless Chrome | B. Desktop preview webview | C. Server preview browser |
|---|---|---|---|
| Code | `apps/server/src/htmlRender/headlessChrome.ts` | `apps/desktop/src/preview/Manager.ts` + `DesktopBrowserHost.ts` | `apps/server/src/preview/ServerBrowser*.ts` |
| Driver | Raw CDP over a pipe (`headlessChrome.ts:178-212`) | Electron `webContents.debugger`, relayed to the server as a CDP WebSocket (`DesktopBrowserHost.ts:2`, `DesktopBrowserChannel.ts:2`), driven by Playwright `connectOverCDP` (`ServerBrowserContexts.ts:303-313`) | Playwright `chromium.launch` on the same executable (`ServerBrowserContexts.ts:186-188`) |
| Browser binary | `chrome-headless-shell`, pinned and **downloaded** from `storage.googleapis.com` (`PreviewBrowser.ts:24-56`, `:88`) | Electron's own Chromium. Nothing to download | Same `chrome-headless-shell` as A |
| Can load the real app shell? | **No.** It serves one in-memory HTML page. Every other request to its origin fails with `AccessDenied` (`headlessChrome.ts:300-319`), and other traffic goes through `publicProxy`, which blocks local networks (`headlessChrome.ts:49-50`), so neither the bundle nor the local API can be reached | Yes. It loads any URL (`Manager.ts:2211-2213`) | Yes. It loads any URL, including loopback dev-server targets (`tools.ts:74-75`) |
| Exact placement size | Yes. `Emulation.setDeviceMetricsOverride` per page (`headlessChrome.ts:480-485`) | Weak. The viewport is the panel the user sees; resizes wait on the renderer's layout and can draw nothing (`ServerBrowser.ts:126-138`) | Yes. `preview_resize` freeform (`tools.ts:115-126`) |
| A11y snapshot | None. Only a screenshot and console capture (`headlessChrome.ts:516-537`) | Playwright `ariaSnapshot` (`ServerBrowserPage.ts:724`) | Same as B |
| Console / network capture | Console, exceptions and Log entries (`headlessChrome.ts:135-154`) | `consoleEntries` and `networkEntries` in each snapshot (`ServerBrowserPage.ts:642-643`, `:766-767`) | Same as B |
| Needs a window | No | Yes. A tab in the desktop window, shared with the user. Background windows are throttled; capture turns throttling off on purpose (`Manager.ts:698-724`) | No |
| Windows offline | Only if the binary is put in place (see below) | Yes | Only if the binary is put in place |
| Extra cost | About 125 MB of disk; 2 concurrent browsers (`HtmlRender.ts:361`); a cold launch per capture | None. It competes with the user for the tab and the panel size | About 125 MB of disk; Playwright is already a dependency (`ServerBrowserContexts.ts:14`) |

### Putting `chrome-headless-shell` in place offline

`PreviewBrowser` looks for `<baseDir>/tools/chrome-headless-shell/<platform>/<VERSION>/chrome-headless-shell.exe` before it tries to download (`PreviewBrowser.ts:173-190`, `:365-367`). The download is then checked against a pinned size and SHA-256 (`PreviewBrowser.ts:197-235`). On Windows 10/11 x64 the pinned archive is `win64`, 127,879,225 bytes (`PreviewBrowser.ts:50-53`). For an airgapped site the Tonicode installer, or a one-time copy from the SMB share, unpacks that zip into that folder. Nothing else changes. Re-pinning `VERSION` means shipping the new zip too.

Not checked: pointing `executable` at the Microsoft Edge that ships with Windows (Chromium, supports `--headless=new` and the CDP pipe). It would avoid the 125 MB, but its version drifts with the machine and the pin comments warn about old builds (`PreviewBrowser.ts:24-27`).

## Why C over A and B

- **A** cannot reach anything except the one page it is handed. To use it, every plugin preview would have to be compiled into a single self-contained HTML file (up to 25 MiB, `headlessChrome.ts:58`) with mocked data. That is not the real shell, live data calls cannot be tested, and there is no accessibility tree. Its useful parts are worth copying: the settle step (`document.fonts.ready` plus two animation frames, `headlessChrome.ts:156-158`) and emulated `prefers-color-scheme` (`headlessChrome.ts:451-456`).
- **B** needs no binary, but its size is the user's panel, it shares the tab with the user, and it needs the desktop window running and not throttled. A text-only agent loop that renders "side panel at 360x720, then home widget at 320x200" fights all three.
- **C** has the same snapshot, console, network and `preview_act` code as B (`ServerBrowserPage.ts`), plus exact size, isolation and no window. Its only gap is the binary, which can be put in place once per install.

Keep B as the place where the **user** watches the same route (screenshots go to the user, #24). Both hosts share the page code, so the route and the lint script work in either.

## Proposed shape (smallest version)

1. A web route, for example `/plugin-preview?plugin=<id>&placement=<side-panel|page|home-widget|status|chat>&w=&h=&theme=`. It renders the real providers, theme CSS and component library, plus a fixed-size placement frame `[data-plugin-preview-root]` that hosts the view inside an error boundary.
   - Assumes #26: the view module can be loaded by URL from the built-in server inside a normal browser page.
   - Assumes the built-in server serves the bundled client over HTTP. `cli/config.ts:418` sets `staticDir` from the bundled `client/` folder when not in dev, and `http.ts:705-725` serves it. The desktop's production window loads the app over a custom scheme instead (`ElectronProtocol.ts:112`), so check that the desktop's built-in server also has the client folder.
   - Needs a short-lived credential for the headless browser context, scoped to the draft plugin's thread.
2. `plugin_preview` (a server service method, not inline handler code) opens a server-browser tab on that route at `w x h`, waits for settle and for pending data calls to finish, then returns:
   - `locator('[data-plugin-preview-root]').ariaSnapshot()` (Playwright; the page-level call is at `ServerBrowserPage.ts:724`), capped like `preview_snapshot` (about 20 KB, `tools.ts:148`).
   - Console errors, `pageerror`, and the error boundary's caught error.
   - Failed data calls. These are best taken from the server side, where the plugin's own server code runs `connector.fetch`. The browser's `networkEntries` only show the page's call to the plugin server.
   - Layout warnings from one injected script (below).
3. `preview_act` keeps working on the same tab for interaction.

## Layout warnings: detection and false positives

Run the script once after settle: `await document.fonts.ready`, then two `requestAnimationFrame`s, then no pending data calls. Scope it to `root = document.querySelector('[data-plugin-preview-root]')`. Use a 1 px tolerance everywhere to absorb subpixel rounding. Report each warning with a short CSS path plus the element's role and name, so the model can find it in the ARIA snapshot. Cap the list and add an "N more" line, the way `headlessChrome.ts:323-325` caps console output.

| Warning | Detection | False-positive risks and mitigations |
|---|---|---|
| **Overflow beyond placement** | `root.scrollWidth > root.clientWidth + 1` (horizontal), and `root.scrollHeight > root.clientHeight + 1` when the placement does not scroll (status item, home widget). For each descendant, compare `getBoundingClientRect()` with the root rect, and skip it if an ancestor between it and root has computed `overflow` other than `visible` (it is clipped by its own scroll box). | Vertical scrolling is normal in a side panel or page, so flag vertical overflow only where the placement says "no scroll". Elements mid-transition: Playwright's `animations: "disabled"` or a style that sets `transition: none` before measuring. Base UI popups are portalled to `body`, so they are not descendants and do not false-positive. Negative margins used on purpose (full-bleed): rare; accept. |
| **Zero-size element** | Descendants with `display !== 'none'`, `visibility !== 'hidden'`, `getClientRects().length > 0` and width or height `< 1`, **and** content that is meant to be seen: text, children, `img`/`svg`/`canvas`, or an interactive role. A `ResizeObserver` on the same nodes catches containers that stay at 0 after settle (the classic case is a chart in an auto-height parent). | Screen-reader-only text (`sr-only`: 1x1 with a clip). Skip elements whose `clip`/`clip-path` hides them, or that have the `sr-only` class. Empty placeholders and `<br>`: require content. Virtualized lists: off-screen rows are absent, not zero-size, so this is fine. |
| **Overlapping elements** | For each interactive element and each text-bearing leaf inside root, call `document.elementsFromPoint()` at the centre (and the four inset corners) of its rect. If the top hit is neither the element nor a descendant or ancestor of it, report "X is covered by Y". This is more robust than pairwise rect intersection because it respects z-index and stacking contexts. | Designed overlays (a badge on an avatar, an icon inside an input, a sticky header over scrolled content). Only report when the covering element is itself a text or interactive leaf, and the overlap is more than about 25% of the smaller box. Ignore `position: sticky`/`fixed` coverers when the root is scrolled. |
| **Cut-off text** | For elements with direct text and computed `overflow`/`overflow-x` of `hidden` or `clip`: `scrollWidth > clientWidth + 1` or `scrollHeight > clientHeight + 1`. Also `-webkit-line-clamp` set, with `scrollHeight > clientHeight`. For text clipped by an **ancestor**, compare `Range.getClientRects()` of the text node with the nearest clipping ancestor's rect. | Intentional truncation with `text-overflow: ellipsis` (table cells, titles). Report it as info, or a warning only when there is no `title` or tooltip and no accessible name with the full text. Fonts: offline machines may fall back to other fonts with different metrics. The settle wait on `document.fonts.ready` covers loading, not fallback, so run the preview on the same machine as the user, which C does. |
| **Empty view** | Root rect area `< 1`, or `root.innerText.trim() === ''` and no visible `img`/`svg`/`canvas`/`video` with a non-zero size, measured **after** pending data calls finish. | A spinner or skeleton still shown because data never arrived. Report it as "still loading after Ns" next to the failed or pending calls instead of as "empty". An intended empty state should still render text ("No issues"), so flagging a blank one is correct. |
| **Hard-coded colours** | Two checks, cheapest first. (1) **Static lint** of the plugin source: hex, `rgb()`/`hsl()`/`oklch()` and named colours in `style` props or CSS, and Tailwind palette or arbitrary classes (`bg-red-500`, `text-[#333]`) instead of semantic token classes (`bg-background`, `text-muted-foreground`; tokens are defined in `apps/web/src/index.css:1146-1270`). It gives an exact file and line. (2) **Runtime theme diff**: render the same route in light and dark (`Emulation.setEmulatedMedia`, as at `headlessChrome.ts:451-456`, or the app's theme setting). Then compare computed `color`, `background-color`, `border-color`, `fill` and `stroke` for each root descendant. A non-transparent value that does not change between themes, on an element whose inherited token colours did change, is hard-coded. | Status and brand colours that are meant to be fixed, and chart series colours. Allow a short list of token-backed status colours, and let a plugin mark a node `data-fixed-color`. `color-mix()` and alpha make computed values that match no token exactly, so the theme diff is better than "is it in the token set". SVG icons using `currentColor` pass by construction. The runtime check doubles render time, so run it only when the static lint is clean or not conclusive. |

All of these read only the DOM, CSSOM and `getComputedStyle`. None needs pixels, so they work the same in options B and C.

## Not covered

- How plugin code is loaded and hot-reloaded (#26). This research assumes it is loadable by URL in a plain browser page.
- Credential minting for the headless context: needs a design. The existing pairing and session model is in `docs/internals/04_environment-auth.md`.
- Nothing was run. No prototype of the route or the lint script exists yet. The false-positive notes are from experience with these DOM APIs, not measured on real plugins.
