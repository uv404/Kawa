# herdr layouts, mods and themes: what is worth stealing

Research for [#100](https://github.com/uv404/tonicode/issues/100), map [#98](https://github.com/uv404/tonicode/issues/98). Read 2026-12-02.

Sources (primary only):

- Site: https://herdr.dev, https://herdr.dev/guide/, https://herdr.dev/gallery/, a gallery detail page (https://herdr.dev/layouts/zuccs/herdr-office-layout--office/).
- App repo, Apache 2.0: https://github.com/herdrdev/herdr-app, pinned at commit `be056017fb72d48012b5c2074abab6e370cf9686`. Links below as `AGENTS.md:N` mean [`defaults/AGENTS.md` line N](https://github.com/herdrdev/herdr-app/blob/be056017fb72d48012b5c2074abab6e370cf9686/defaults/AGENTS.md) at that commit; other paths are relative to that repo root.
- Community layouts, at the commits the herdr.dev home page pins:
  - Office: https://github.com/zuccs/herdr-office-layout/tree/773ff6c059f86450027448e22d15ffe5ad9c2ab9/office
  - Radar: https://github.com/sushmitsarmah/herdr-layouts/tree/5c0136fe4656416448f7813b39b9fd39460e1d6c/radar
  - Kanban: https://github.com/dougcunha/herdr-mods/tree/ee9ecfc435c506d128180f20f2288d99ce91cc5e/kanban-app

Key context: the herdr app is **native**, not web. It is Rust on GPUI. Mods are JavaScript in an embedded QuickJS runtime (`crates/herdr-shell/Cargo.toml`, feature `quickjs`) that describes GPUI elements: "There's no DOM: the script describes, Rust draws" (`AGENTS.md:43-51`). No HTML, CSS, web view, Node APIs or `setTimeout` (`AGENTS.md:38-41`). So the boundary between data and code sits differently than it would in Tonicode's React app.

## 1. The layout file format

One file per layout, `~/.config/herdr-app/layouts/<name>.json`, one whole window per file (`AGENTS.md:182-186`). `layout.switch` / `ctrl-shift-l` cycles through them. The layout is applied live, and an invalid file keeps the last good one (§7).

**A tree of four node types** (`AGENTS.md:261-273`; Rust types in `src/layout.rs`, `enum Content` and `struct Node`):

- `block` shows `content`, which is exactly one of:
  - `{ "mod": "<folder>", "props": {...} }`: a mod view with props.
  - `{ "terminal": "t7" }`: one specific terminal.
  - `{ "tab": "active", "pane": {...} }`: the shown tab's split terminals, with a **pane frame** spec.
  - `{ "agent": "focused" }`: one agent's terminal at full size, driven by `agent.focus` / `agent.next`.
- `row` / `column`: children side by side or stacked.
- `stack`: shows one child (`"active": "<child id>"`), with an optional `header` (a mod that draws tabs, or a built-in `"tabs"` strip).

**Common node properties** (`AGENTS.md:275-346`): `id`, `size` (`{px}` or `{weight}`), `min`, `max`, `hidden`; paint (`background` as color, gradient or image; `border`, `radius`, `shadow` sm/md/lg, `focus`, `corners`, `padding`); for row and column, `gap`, `divider` (with hover/active colors) and `resizable`; `movable`; `floating` (blocks over a node that snap to an edge, with an optional `peek` drawer, `AGENTS.md:607-640`); `window_drag`.

**Root-only fields** pick host behaviours by mod name:

- `titlebar: "none"` and `traffic_lights`
- `window_blur`
- `title`: the name Settings shows
- `preview`: an SVG or PNG for the settings picker
- `terminal_menu`, `link_handlers` and `toast`: swap in a mod for the right-click menu, link clicks and notifications. An unknown mod falls back to the shipped one and logs a warning (`AGENTS.md:322-354`).

**Pane frames** (`AGENTS.md:532-605`): the `tab` block's `pane` object styles every split pane: `gap`, `radius`, `background`, `border`, `focus`, `veil` (dim unfocused panes), `lone`, and a `header` that is a mod drawn once per pane (`props().pane`, `props().terminal`), positioned top or bottom, shown always or on hover.

**Layout options** (`AGENTS.md:378-460`): a root `options` object declares `switch` or `choice` settings. They appear in Settings > Look while the layout is active. Choices take 2 to 6 values. Keys must match `^[a-z_][a-z0-9_]*$`. An option can `set` _look_ fields on existing node ids: visibility, size, gap, padding, colors and so on. The reader **rejects** structure or content changes, theme changes, unknown ids and undeclared values. An unknown option kind is skipped and reported, and the rest loads. Mods read the chosen values with `layoutOptions()`. Chosen values go to `settings.json` under `layouts.<layout>.<key>`.

**State is kept apart from the file** (`AGENTS.md:255-259`). Clicks (sizes, shown/hidden, active stack child, floating spots, theme picks) live in `layouts/.state/`. A deliberate edit to the layout file beats a saved click on the same field.

**Validation is serde, not a published schema.** No JSON Schema file exists in the repo (searched `git ls-files` for "schema"). `Node` is deserialized with `#[serde(flatten)]` looks and `untagged` content, plus hand-written `validate` functions for options (`src/layout.rs`). Unknown fields are ignored (`AGENTS.md:404`).

## 2. How Office, Radar and Kanban are built

All three follow one pattern: **a small layout JSON plus one big mod that plays several roles, chosen by `props`.** The layout is data. Everything that makes the layout distinctive is mod code.

|                           | Layout JSON                                  | Mod code                                                                | What the JSON does                                                                                                                                                                                                                                                 | What the code does                                                                                                                                                                                                         |
| ------------------------- | -------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Office** (zuccs)        | `office/layouts/office.json`, 1 KB, 3 blocks | `mods/office/main.js` 388 lines + `art.js` 209 lines, plus a pixel font | column: `office-floor` (mod `office`), `office-rail` (mod `office`, `role: "rail"`), `office-desks` (`tab: active`, pane header = mod `office`, `role: "pane"`); theme `graphite` + `colors` overrides, wood-colored borders                                       | the whole pixel-art room, sprites as palette-letter rows, walking workers per agent, native `transition`/`loop` animation; clicks run `agent.focus` and `tab.new`; calls `setAgentOrder` (`office/RECIPE.md` "Built from") |
| **Radar** (sushmitsarmah) | `radar/layouts/radar.json`, 1.4 KB           | `mods/radar/main.js` 110 lines + `sweep.svg`                            | row: left column of 3 blocks, all mod `radar` with roles `top` / scope / `contacts`, plus a `tab: active` block whose pane header is `radar` with `role: "pane"`; theme `moss`, fonts, colors                                                                      | the scope, blips placed by a hash of the address, the contacts table; the sweep is native `.spin(4000)`; click runs `agent.focus` (`radar/RECIPE.md`)                                                                      |
| **Kanban** (dougcunha)    | `kanban-app/layouts/kanban.json`, 4 KB       | `mods/kanban/main.js` 1,565 lines + `ui.js` 132 + `waiting.js` 263      | sidebar reuses shipped mods (`workspace-chrome`, `spaces`, `workspace-status`, `files`); a `stack` switches between a board view (mod `kanban` `part: "board"` + `{agent: "focused"}` detail block) and a tabs view (`tab: active` with the shipped `pane` header) | the board columns by agent status, a bar, settings (`kit.json`), and driving the layout at run time with `run("layout.select"/"layout.show"/"layout.hide"/"layout.set")` and `shared("layout")`                            |

Takeaways:

- **"Layout" in herdr means layout JSON plus a bundled mod.** A gallery layout is a folder with `layouts/<name>.json` and every `mods/<name>/` it needs (`AGENTS.md:657-663`). Only the arrangement, the look and the use of host parts are data. The "world" (office, radar scope, board) is always code.
- **One mod, many slots.** Each layout reuses a single mod in 3 or 4 blocks, with `props.role` or `props.part` picking which piece to draw. The pane header is a mod slot too. This keeps shared state in one module.
- **Host parts do the heavy lifting.** Terminals come in via `{tab: "active"}` and `{agent: "focused"}` blocks. A layout never reimplements terminals.
- **A mod drives the layout through commands.** Examples: `run("agent.focus")` to show an agent, and `layout.show` / `layout.hide` / `layout.select` / `layout.set` to change the tree (Kanban). The Office's click on a worker simply focuses that agent, and the `{tab: "active"}` block follows.

## 3. The mod API surface

A mod is `mods/<name>/` with `main.js` (a default-exported class extending `View`, with `init(props, cx)` / `render(cx)` / optional `close(cx)`), `mod.json`, an optional `link.js`, and assets (`AGENTS.md:1109-1118`, `1222-1302`). The full typed surface is in `defaults/herdr.d.ts` and `gpui-kit.d.ts`. Both are rewritten on every start "to match this version" (`AGENTS.md:49-51`).

**`mod.json` declares** (`AGENTS.md:1109-1135`, `1169-1180`):

- `place` (right/left/top/bottom/none) and `size`: where the mod docks the first time it is seen.
- `focusable`.
- `palette`: command palette entries that run an app command or `<mod>.<command>`.
- `link_handlers`: regex rules for terminal links.
- `overlay` size.

**Live data, read in `render`, re-rendered automatically** (`AGENTS.md:1395-1420`): `spaces()`, `machines()`, `agents()`, `terminals()`, `panes()`, `focused()`, `layout()`, `layoutOptions()`, `theme()` (named colors), `settings()`, `keys()`, `commands()`, `layouts()`, `terminalRows()`.

**Acting:**

- `run(command, args)`: any app command. `herdr-app commands` lists them.
- Overlays: `openOverlay({mod, props, kind: dialog|popup|window, layout?})` and `closeOverlay`. A window can hold a whole sub-layout, including terminals.
- Notifications: `notify(...)`, with an optional action.
- `setAgentOrder(...)`: the mod owns the order of agent navigation.
- Window chrome: `setWindowTitle`, `setBadge`.

**State:**

- `shared(key)` / `setShared(key, value)`: global and cross-mod, and setting a key re-renders every mod.
- `localStorage`: per mod and props.
- `nextCommand()`: receives key commands sent to this mod.

**Machine access, unrestricted** (`AGENTS.md:1445-1486`): `exec` (local or on a remote machine), `hc(...)`, `fetch`, `readTextFile`, `writeTextFile`, `watchFolder`, `fs/promises` (reads in home, writes under `~/.config/herdr-app`), `pickFolder`, `pickFiles`, `playSound`. "Mods are trusted code: commands and network access (including `fetch`) are unrestricted" (`AGENTS.md:1484`).

**What a mod can replace:**

- **Everything in the default UI.** "Nothing in the default interface is special: the spaces sidebar, the agents list, the tab bar, menus, dialogs and notifications are built from the same parts you have" (`AGENTS.md:17-20`). The shipped chrome lives in `defaults/mods/*` (`sheet-side`, `sheet-tabs`, `sheet-pane`, `toast`, `menu`, ...) and in `defaults/frame/*` (welcome, settings, palette).
- The root-level `toast` / `terminal_menu` / `link_handlers` fields swap the host's notification, menu and link behaviour.

**What a mod cannot do** (`AGENTS.md:38-41`):

- Draw outside its block, except through overlays.
- Change how a terminal draws text.
- Touch other mods' code at run time.

**Lifecycle** (`AGENTS.md:1134-1150`):

- Hot reload on save.
- A copy lives while its block is in the layout, even hidden.
- Switching layout starts that layout's mods fresh.
- `close()` gets 250 ms.

**Performance rule:** animate natively (`.frames`, `.spin`, `.loop`, `.transition`), never with a timer, because "every redraw of a mod redraws the whole window" (`AGENTS.md:1285-1302`).

## 4. Theme format

There are two layers (`AGENTS.md:462-530`):

1. **`themes/<name>.json`**: terminal-first.
   - Fields: `{ background, foreground, selection, cursor?, ansi: [16], colors?: {...} }`, all `#rrggbb`.
   - Panel colors are _derived_ from the terminal colors, and `colors` overrides any named token. Example: `defaults/themes/win98.json` overrides `surface`, `popover`, `raised`, `hover`, `border`, `input`, `muted`, `dim`, `accent`, `accent_foreground`, `ring`, and the status colors `working` / `blocked` / `done` / `idle` / `unknown`.
   - Built-in themes: `graphite`, `ink`, `moss` and `paper`.
   - A theme file named like a layout (`themes/win98.json`) belongs to that layout, and Settings offers it only there.
2. **The look on the layout node**, which cascades down the tree:
   - `theme`: a name, or `{ "light": ..., "dark": ... }`.
   - `colors`: overrides by token name.
   - Fonts: `font`, `font_size`, `ui_font`, `font_weight`.
   - Terminal metrics: `terminal_padding`, `terminal_line_height`, `terminal_opacity`, and so on.

   Priority: **the theme picker beats the layout's look, which beats `settings.json`.** A layout ships its own fonts as `.ttf`/`.otf` in a mod's `fonts/` folder, "so a layout and its mod folder travel together" (`AGENTS.md:506-514`).

Named tokens (`AGENTS.md:1406-1412`): `background`, `canvas`, `chrome`, `surface`, `popover`, `raised`, `hover`, `selected`, `border`, `input`, `foreground`, `muted`, `dim`, `accent`, `accent_foreground`, `solid`, `solid_foreground`, `selection`, the status colors, and `ansi0..15`.

## 5. How AGENTS.md teaches an agent to edit config

- **The app writes the manual into the config folder.** It is `~/.config/herdr-app/AGENTS.md`, "Written by the Herdr app on every start. Edits here are overwritten" (`AGENTS.md:3`), so it always matches the installed version. The guide page's whole tutorial is one prompt: "Read ~/.config/herdr-app/AGENTS.md" (https://herdr.dev/guide/).
- **Personal notes live in a separate file.** `AGENTS.local.md` holds the person's own setup notes, and herdr never touches it (`AGENTS.md:5-7`).
- **The manual frames the folder as the interface.** It opens with "This folder is the Herdr app's whole interface, as files", followed by request-to-action examples ("a sidebar of my PRs", "make it warmer") (`AGENTS.md:9-20`).
- **It has a file table**: which file decides what, and which files are written by herdr and must not be edited (`AGENTS.md:78-96`).
- **Shipped things are read-only; the agent clones them.**
  - `layout.clone` and `mod.clone` copy a shipped item. The clone records `cloned_from` and is never updated.
  - If the agent edits a shipped file anyway, the next start moves it to `<name>-edited` and restores the original (`AGENTS.md:222-253`).
  - The agent puts look changes in `settings.json`, so it does not have to clone at all.
- **The feedback loops are spelled out**:
  - `<name>.error` files after every edit (`AGENTS.md:53-58`).
  - `herdr-app check <mod>`: "Never call a mod done without a passing check" (`AGENTS.md:59-63`, `1206-1220`).
  - `herdr-app shot` gives the agent a PNG of the window (`AGENTS.md:67-76`).
  - `herdr-app status`.
  - `herdr-app --skill` and `hc --skill` print the manuals (`AGENTS.md:1488-1499`).
- **The manual ends with house rules** (`AGENTS.md:1501-1507`): one mod per idea; don't edit `AGENTS.md` or the `.d.ts` files; don't touch other mods.
- **It is long.** 1,507 lines, written in plain language with exact values, and it covers every field.

## 6. Gallery and sharing

- **Publishing is GitHub only** (`AGENTS.md:695-698`):
  - Put the folder in a public repo.
  - Write a `RECIPE.md` and save a `preview.png`.
  - Add the repo topic `herdr-layout` or `herdr-mod`.
  - "It shows up at herdr.dev/layouts or herdr.dev/mods within the hour."
  - At read time the home page claimed 312 layouts, 576 mods and 533 people. GitHub search reported 711 `herdr-layout` and 1,211 `herdr-mod` repos. That gap suggests the gallery filters what it indexes, but this was not verified.
- **Each gallery entry is pinned to a commit.** Every entry carries `owner`, `repo`, `name`, `commit` and a `layout` path. Example: Office is `{"owner":"zuccs","repo":"herdr-office-layout","commit":"773ff6c…","layout":"office/layouts/office.json"}` (herdr.dev home page source).
- **The detail page offers one line to paste into the agent**: "Read ~/.config/herdr-app/AGENTS.md, then add this layout: herdr.dev/layouts/zuccs/herdr-office-layout--office". It also says "Layouts aren't reviewed by Herdr", with a Report link (https://herdr.dev/layouts/zuccs/herdr-office-layout--office/).
- **There is no installer: the agent is the installer** (`AGENTS.md:664-693`):
  1. Read the recipe and every file first. Tell the person if a mod uses the network, runs programs, or reads outside its folder.
  2. Copy the files and never overwrite. Rename on a clash, rewriting the `mod` references.
  3. Adapt only where the setup's assumptions don't hold. If the files don't work on this version, rebuild from the recipe.
  4. Merge the mod's `keys.json` into the person's, and ask before replacing a key they use.
  5. `herdr-app check` each mod, then `layout.switch`.
- **The recipe is the portable artifact; the files are "one build of the recipe".** `RECIPE.md` has a fixed outline: what you see, how it behaves, built from, watch out, done when. It is written so another agent can rebuild the layout or mod from an empty folder (`AGENTS.md:700-710`). This is how herdr survives API drift without versioned compatibility.
- **Official examples are separate**: `herdrdev/herdr-layout-examples` ("Not official: take them apart"). The gallery's `community` and `example` filters use the `data-kind` attribute in https://herdr.dev/live/gallery.js.

## 7. How a broken mod or layout is kept from breaking the app

Herdr uses several layers, each from source:

1. **Config files: last good version plus an error file.**
   - An invalid layout, `keys.json`, `settings.json` or `programs.json` is not applied. The previous version stays, and `<what>.error` says why (`src/window.rs`, `fn report` and `fn report_layout`; `AGENTS.md:55-58`).
   - Unknown option kinds are skipped and the rest loads.
   - An unknown `toast` / `terminal_menu` mod falls back to the shipped one.
   - A corrupt `shared.json` is moved aside as `.corrupt-<time>`.
2. **Mod reload: a broken save keeps the old build running.** The error shows in `herdr-app status` (`AGENTS.md:1139-1141`).
3. **Render errors: the last working render plus a banner.** A throwing render does not blank the view. It shows "This view could not be re-rendered; showing the last version that worked" over the last good snapshot, with a copy button (`crates/herdr-shell/src/runtime.rs`, `fn error_banner`).
4. **A resource sandbox per QuickJS runtime** (`crates/herdr-shell/src/engine/quickjs/sandbox.rs`, applied in `engine/quickjs/mod.rs`):
   - A 256 MiB heap limit, so a leak becomes a catchable exception rather than an OOM kill.
   - A 1 MiB stack.
   - An interrupt deadline per host call: render 50 ms, event 500 ms, module evaluation 5 s.
   - `eval` and dynamic code are withheld.
   - Built-in prototypes are frozen.
   - Tests cover recovery from a broken mod (`src/window.rs`, `check_failed_load_recovery`).
5. **The escape hatch is a hard-coded key.** `ctrl-alt-shift-escape` cannot be rebound. It moves the shown layout and `keys.json` aside as `*.reset-<time>` and loads the default `main` (`src/window.rs`, `fn reset`; `AGENTS.md:64-66`).
6. **Shipped files cannot be corrupted.** They are rewritten on every start, and edits to them are rescued to `<name>-edited` (`AGENTS.md:222-253`). `layout.reset` keeps the old file as `.old-<time>`.
7. **`herdr-app check` is a preflight.** It loads the mod once and renders its first description. It does not lay out the mod or run async states (`AGENTS.md:59-63`). In the Office recipe's experience it panics on any mod that uses `.transition()` (`office/RECIPE.md` "Watch out"). So check is a floor, not a proof.

**What herdr does not do:** isolate privileges. Mods have full `exec`, `fetch` and file access. The sandbox protects the _window_ from runaway code, not the _machine_ from a hostile mod. Install-time disclosure (step 1 in §6) is the only guard.

## Fit with the map's decisions (#98)

**Fits: steal these.**

- **Layouts as a JSON tree of named parts.** This matches herdr's `block` / `row` / `column` / `stack`. Steal three things:
  - **The content kinds.** herdr has `{tab: active}` (split terminals) and `{agent: focused}` (one agent, driven by navigation commands). For Tonicode these map to a chat part bound to the focused thread and a thread-grid part. The **4-thread grid** acceptance case is a `row` / `column` of four such parts.
  - **`stack` with `active`**, for switching views without code.
  - **Root-only fields** for title, `preview` image and host behaviour.
- **Options declared in the layout, with patches limited to looks.** Options may change looks on existing ids but never structure or theme. They surface in the existing Settings card. This is a good, schema-able answer to "documented per-part options", and Tonicode already prefers native Settings UI.
- **One plugin view in several slots via `props.role`.** It answers part of the open question on the map: the Kawa office is one plugin view used in a world slot and possibly a pane-header slot.
- **A plugin view drives the layout through host commands.** herdr examples: `agent.focus`, `layout.show` / `layout.hide` / `layout.select`, `setAgentOrder`. This directly answers "how a plugin view asks the host to open a thread in a chat part": give views a small command set (`thread.focus`, `layout.show` / `layout.hide`, set navigation order) rather than letting them render chat.
- **Brand fonts ship as plugin files next to the layout**, matching the decision not to inline fonts in theme CSS.
- **A theme named after a layout is offered only there**, which fits brands bundling a theme.
- **Click state is separate from the authored file**, and an authored edit beats a click. This answers the open question on persisting split sizes: per-device state lives outside `plugin.json`, keyed by layout and node id.
- **Fallbacks rather than failures.** herdr falls back on an unknown mod, an unknown option or a missing mod, which matches "a disabled plugin's active layout falls back to Classic". The `<name>.error` sidecar maps onto what `plugin_check` reports as text.
- **An unrebindable escape hatch** that resets to the default layout. This maps to Classic and safe mode, and is worth a fixed key plus a command palette entry.
- **AGENTS.md written into the config folder by the app**, versioned with the build, plus a user-owned `.local.md`. It maps onto the `plugin_draft` authoring guide. Copy the feedback-loop habits: the error file, `check`, `shot` (≈ `plugin_preview`) and "never call it done without a passing check".
- **`RECIPE.md` as the shareable brief**, with the files as "one build of it". This suits weak models and version drift. A rebuild from the recipe is a fallback when a shared plugin no longer validates.
- **Clone instead of editing shipped things**, with `cloned_from`. It fits "Classic always the way back": Classic is read-only, and people clone it.

**Conflicts: do not copy these as-is.**

- **There is no published schema.** herdr validates with serde and ignores unknown fields, and its manual is 1,507 lines of prose. The map requires a schema check that survives GLM-class models. Unknown fields should be _reported_ by `plugin_check`, not silently ignored.
- **Every herdr "world" layout is code.** Office, Radar and Kanban are mostly JavaScript (from 110 to over 1,900 lines). The data layout only arranges and styles them. This supports the map (a data layout plus a plugin view for the Kawa office). But it means the office itself is a plugin view, not layout data, and weak models will be writing that view.
- **Mods replace all chrome.** herdr's built-in sidebar, tabs, menus and toasts are themselves mods, so anything can be swapped. The map keeps built-in parts and makes only a scoped exception to "plugins add, never replace". Do not adopt the root-level `toast` / `terminal_menu` overrides or chrome-as-mods.
- **Mods get unrestricted machine access.** `exec`, `fetch` and file writes are open, with a per-runtime CPU and memory sandbox only. Tonicode views are full trust inside an error boundary (`docs/internals/18_plugins.md`), so the trust model is similar. But herdr's install-time "tell the person what it reaches" step matters for a shared gallery, and an airgapped install cannot fetch from GitHub anyway.
- **The gallery is GitHub topics plus herdr.dev, with the agent as installer.** This does not fit an airgapped desktop. Keep the shape (a folder plus recipe plus preview, pinned commit, one paste-able line) and swap the transport for the existing plugin install and drafts.
- **Selection is per window, from a file name.** herdr picks the layout by file and `ctrl-shift-l`, and the theme picker overrides the layout's theme. The map picks per device through Settings, the palette and `t3_layout_set`. Keep herdr's priority rule (theme picker > layout look > settings) only if brands are opt-in per person, as decided.
- **Mods are QuickJS plus GPUI with timing budgets.** Tonicode views are React in the app window, so the 50 ms render budget and the frozen-prototype sandbox do not transfer. The error-boundary "last good render plus banner" idea does.
