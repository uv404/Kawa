# How plugin view code loads into the running app

Research for [uv404/tonicode#26](https://github.com/uv404/tonicode/issues/26). Base: `origin/main` at `bf961f8121`. Reference: get-bb/bb (paths prefixed `bb:`). Decisions this builds on: #24, ADR 0001 (views run in the app window, no sandbox), ADR 0002 (plugins only add), #27 (Recharts 3, lazy-loaded).

## Answer

The Tonicode server builds each plugin view on demand with **esbuild** (TSX to one ESM file) and **Tailwind v4's compiler** (plugin classes to one CSS file). It serves both from a new `/api/plugins/...` route. The web client loads them with `import()` and a `<link>`. React, the component library and the other allowed packages are not bundled into the plugin. They come from a lazily loaded runtime object that the host installs on `globalThis`. This is bb's model with three changes: no npm toolchain download, Tailwind input taken from T3 Code's real `index.css` through `@reference`, and only the packages the host already ships are importable.

## What bb does

- **Build.** `bb:packages/plugin-build/src/build-plugin-app.ts:624-741` runs esbuild with `bundle`, `format: "esm"`, `platform: "browser"`, `jsx: "automatic"` and a `process.env.NODE_ENV: "production"` define (650-674). It then compiles Tailwind and writes `dist/app.js`, `dist/app.css` and `app.meta.json` into place atomically (735-737).
- **Shared modules.** An esbuild plugin resolves every shared specifier (react, react-dom, jsx-runtime, the SDK, portal-based Radix families, sonner, clsx, tailwind-merge, cva and others: `bb:packages/plugin-build/src/runtime-shims.mjs:70-80`) to a shim module. That shim reads `globalThis.__bbPluginRuntime[slot]` and re-exports a fixed list of names (`build-plugin-app.ts:134-154`, `339-379`). The names come from a generated export manifest (`build-plugin-app.ts:127-131`). The host fills the global in `bb:apps/app/src/lib/plugin-frontend.ts:231-262`. The policy for admitting a module to the shared set: either it needs to be a singleton (one React, one portal and focus stack), or the host already carries it. A shared namespace defeats host tree-shaking, so bb weighs each one against its boot budget (`runtime-shims.mjs:36-62`).
- **Lazy slots.** The build records which runtime slots a bundle used (`build-plugin-app.ts:600-610`, `698`). The host loads those slot groups before it imports the bundle (`plugin-frontend.ts:171-182`).
- **Tailwind.** `build-plugin-app.ts:506-578` compiles `tailwindcss/theme.css` plus a generated copy of the host theme (`PLUGIN_THEME_CSS`, 521-530). It uses `@tailwindcss/node`'s `compile`, with candidates from the `@tailwindcss/oxide` `Scanner` over the plugin folder (544-551). Every utility is then wrapped in `:where([data-bb-plugin="<id>"] …)` (`bb:packages/plugin-build/src/scope-plugin-utilities.ts:17-34`). `:where()` has zero specificity, so the scope changes **which elements** match and not how strongly. A rule the plugin re-emits, such as `.p-4`, therefore cannot reorder the host's own utilities on host elements. `dropHostProvidedTailwind` removes `@property` rules and theme variables the host already defines (`scope-plugin-utilities.ts:130-161`).
- **Loading.** `import(/* @vite-ignore */ url)` (`plugin-frontend.ts:1083`), retried with a query suffix (`383-385`, `846-872`). CSS is applied before the view is published, with a timeout (`646-671`, `939`).
- **Hot reload.** A server-side dev loop debounces file changes by 300 ms, ignores `dist`, `node_modules` and `.git`, rebuilds and then reloads the plugin (`bb:packages/plugin-build/src/plugin-dev-loop.ts:1-60`). The client then reconciles against the new bundle hash (`plugin-frontend.ts:837`, `1174-1200`).
- **Toolchain.** Pinned esbuild and Tailwind versions (`bb:packages/plugin-build/src/toolchain.ts:24-29`). If they are not installed locally, bb runs `npm install` into a cache directory at runtime (`toolchain.ts:136-181`). **That path fails airgapped.**

## The T3 Code side

- **The web build is Vite with React Compiler and Tailwind v4:** `react({ compiler: true })` and `tailwindPlugins(...)` (`apps/web/vite.config.ts:341-342`), wrapping `@tailwindcss/vite` (`apps/web/vite/tailwind.ts:1-12`). Versions are pinned in the catalog: tailwindcss and `@tailwindcss/node`/`oxide`/`vite` 4.3.3, React 19.3.0 (`pnpm-workspace.yaml:63-65,80-81`).
- **The stylesheet is one self-contained file.** `apps/web/src/index.css` (2715 lines) declares the layer order (`:2`) and imports only `tailwindcss` (`:3`). It defines custom variants (`dark`, `light`, `wco`, `any-hover`, `:5-17`), the theme (`:172-179+`) and custom `@utility` classes such as `surface-glass` and `dialog-glass` (`:391-591`). Tailwind generates only the class names it finds in scanned files ([docs](https://tailwindcss.com/docs/detecting-classes-in-source-files)), so the shipped CSS has no rules for classes that only appear in plugin code.
- **The component library is app code, not a package.** `apps/web/src/components/ui/` holds 60 files. They import `~/lib/utils` (`cn` = `twMerge(cx(...))`, `apps/web/src/lib/utils.ts:19-21`) and also app state: `~/hooks/useSettings`, `~/composerDraftStore`, `~/confirmDialog` (`grep` of `components/ui/*.tsx`). A plugin cannot bundle its own copy without duplicating app stores and contexts. The components have to be shared from the running app.
- **The server ships no bundler or CSS compiler.** `apps/server/package.json` dependencies have no esbuild, tailwind or vite. The server is published as `dist` only (`apps/server/package.json:13-14`). Native packages are kept external to the server bundle (`scripts/lib/cli-external-packages.ts:1-22`). The desktop build stages them with `install --prod` (`scripts/build-desktop-artifact.ts:985`) and already adds per-platform Windows binary packages for one dependency (`scripts/build-desktop-artifact.ts:1426-1429`).
- **Desktop CSP blocks scripts from the server origin.** In production the desktop page is served from the custom scheme `t3code://app` (`apps/desktop/src/electron/ElectronProtocol.ts:15-16,111-124`, `apps/desktop/src/app/DesktopApp.ts:211-215`), with `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'` (`ElectronProtocol.ts:73-79,87`). The backend lives at `http://127.0.0.1:<port>` (`apps/desktop/src/backend/DesktopServerExposure.ts:33`). `connect-src` allows `http:` (`ElectronProtocol.ts:83`), so `fetch` works, but `import("http://127.0.0.1:…/view.js")` is refused. `blob:` is not in `script-src` either, and there is no `unsafe-eval`.
- **The web client served by `t3` has no such limit.** The server's SPA responses only set `frame-ancestors 'none'` (`apps/server/src/http.ts:679-683`), so a same-origin `/api/plugins/...` module loads.
- **Server routes are one `HttpRouter.add` each** (for example `apps/server/src/http.ts:516`), merged in `apps/server/src/server.ts:917`.

## Recommendation, point by point

### 1. Where bundling runs: the server, on demand, cached

The server builds the plugin when it is enabled, at `plugin_reload`, and when the app version changes. It uses esbuild's JS API (`bundle`, `format: "esm"`, `platform: "browser"`, `target: "es2022"`, `jsx: "automatic"`), the same options as `bb:build-plugin-app.ts:650-667`. The output goes to a cache directory keyed by (plugin content hash, Tonicode version), not into the plugin folder. Plugin folders sit on SMB shares and in zips (#24), so build output should not travel with them.

- **Airgapped toolchain.** Add `esbuild`, `@tailwindcss/node` and `@tailwindcss/oxide` (catalog 4.3.3, the same version the web build uses) as server dependencies. Add them to the externals list (`scripts/lib/cli-external-packages.ts:3-22`), because both load native binaries from disk. Make sure the Windows x64 binaries (`@esbuild/win32-x64`, the oxide win32 package) are staged, following the fff-bin pattern (`scripts/build-desktop-artifact.ts:1426-1429`). esbuild needs the platform package for the target OS ([esbuild docs](https://esbuild.github.io/getting-started/)). Never take bb's `npm install` fallback (`bb:toolchain.ts:155-181`).
- **Fallback if native packaging fights ASAR:** `esbuild-wasm` behaves the same on every platform and is "sometimes 10x slower" ([esbuild docs](https://esbuild.github.io/getting-started/)). For one small plugin file that is still acceptable.
- **Imports are a closed set.** Plugins have no `node_modules` offline. The esbuild resolver allows relative imports inside the plugin folder plus the runtime specifiers in §3. Any other bare import fails the build with a message that lists what is allowed. `plugin_check` relays that message to the agent.
- **No React Compiler on plugin code.** Compiled and uncompiled components mix freely ([React incremental adoption](https://react.dev/learn/react-compiler/incremental-adoption)). With React 19, compiled code needs only `react/compiler-runtime` ([target docs](https://react.dev/reference/react-compiler/target)). Running the compiler on plugins would mean shipping Babel and the compiler plugin to the server for a performance gain small views do not need. Revisit only if a measured view is slow.

### 2. Tailwind classes in plugin code: compile per plugin against the real `index.css`, scoped with `:where()`

Compile with `@tailwindcss/node`'s `compile()` and candidates from the oxide `Scanner` over the plugin folder, as bb does (`bb:build-plugin-app.ts:531-551`). Change the input: instead of a generated theme copy, use

```css
@reference "<shipped copy of apps/web/src/index.css>";
@tailwind utilities;
```

`@reference` brings in theme variables, custom utilities and custom variants "without actually including the styles" ([Tailwind docs](https://tailwindcss.com/docs/functions-and-directives)). Plugin code then gets the same tokens (`bg-primary`), variants (`dark:`, `any-hover:`) and `@utility` classes (`surface-glass`) as the app, and the output holds only plugin utilities. Because `index.css` imports nothing except `tailwindcss` (`index.css:3`), shipping that one file next to the server is enough. A small fork-owned build step copies it into the server's `dist`.

Then wrap each utility in `:where([data-tonicode-plugin="<id>"])`. Port `scopePluginUtilities` (`bb:scope-plugin-utilities.ts:17-34`) and `dropHostProvidedTailwind` (`130-161`). Without the scope, the plugin sheet's re-emitted `.p-4` comes after the host's `.px-2` in the same `utilities` layer (`index.css:2`). It would then override `class="p-4 px-2"` on host elements. The placement wrapper that mounts a view sets the attribute. Portalled content (dialogs, menus, popovers) renders outside that element, so the portal container needs the same attribute. bb handles this with its portal-scope helper (`bb:build-plugin-app.ts:684-690`).

### 3. Sharing React and the component library: a lazy runtime object, filled from Vite's module graph

The host installs `globalThis.__tonicodePluginRuntime` (as `bb:plugin-frontend.ts:231-262` does) with these slots: `react`, `react-dom`, `react/jsx-runtime`, `@tonicode/ui/<file>` for each file in `components/ui`, `@tonicode/utils` (`cn`), `lucide-react`, `@dnd-kit/*`, `recharts` (#27), and the plugin SDK. Two choices keep this cheap for T3 Code's performance bar:

- **Lazy, per module.** Fill the slots from `import.meta.glob("~/components/ui/*.tsx")` and dynamic `import()`s. That is a Vite feature the web app already uses (`apps/web/src/components/files/pdfDocument.ts:7-16`). Nothing lands in the boot chunk. The server returns the list of runtime slots each bundle used (read from esbuild's metafile, as `bb:build-plugin-app.ts:600-610` does), and the host awaits only those before `import()`, as in `bb:plugin-frontend.ts:171-182`. This avoids bb's tree-shaking cost (`bb:runtime-shims.mjs:52-58`), and Recharts (about 177 kB gzipped, #27) loads only when a view uses it.
- **No export manifest.** bb's shims re-export a generated name list (`bb:build-plugin-app.ts:127-154`). That list would have to be regenerated on every upstream component change. Instead, emit each shim as a CommonJS module (`module.exports = globalThis.__tonicodePluginRuntime["ui/button"]`), so esbuild reads named imports as properties at runtime. *Unverified: confirm in the first spike that esbuild's ESM-from-CJS interop handles every import form the agent writes.* Wrong names still have to fail before the user sees them, so `plugin_check` type-checks against generated `.d.ts` files of the exposed modules (tracked with #31).

One React instance, one Base UI portal and focus stack, one toast manager and one set of app stores come for free, because the plugin code calls the host's modules.

### 4. Hot reload for drafts: rebuild and remount, no Fast Refresh

`plugin_reload`, and a debounced server-side watcher on draft folders (300 ms, ignoring build output, like `bb:plugin-dev-loop.ts:1-8`), rebuild the bundle. The server then pushes "plugin X changed, hash H" on the existing WebSocket. The client calls `import(url + "?v=" + H)`. ESM caches by URL, so the hash makes it a fresh module (bb uses the same trick with its retry suffix, `plugin-frontend.ts:383-385`). The client then remounts the view under its error boundary and swaps the `<link>`. View state resets on each reload, which is acceptable for drafts.

React Fast Refresh needs the refresh runtime in the host. The production host does not include it, so it is not worth adding. Old module instances stay in memory until the page reloads; drafts reload tens of times, not thousands. The Windows watcher details belong to the map's "Windows specifics" item. `plugin_reload` alone already gives the agent a working loop.

### 5. Desktop (Electron) and web (served by `t3`)

| | Web served by `t3` | Desktop production |
|---|---|---|
| Page origin | server origin | `t3code://app` (`ElectronProtocol.ts:15-16`) |
| Plugin JS URL | `/api/plugins/<id>/view.js?v=H`, same origin | `http://127.0.0.1:<port>/api/plugins/...` |
| CSP | `frame-ancestors 'none'` only (`http.ts:681`): works | `script-src 'self' …` (`ElectronProtocol.ts:73-79`): **blocked** |
| CSS `<link>` | works | works (`style-src 'self' 'unsafe-inline'`, `:91`). Or fetch the text and inject a `<style>` element. |

Desktop needs one upstream-file change: add the loopback backend origin to `scriptSources` in `ElectronProtocol.ts:73-79`. A CSP host source accepts a port wildcard (`http://127.0.0.1:*`), so the port does not have to be known when the protocol is registered. The alternative, serving `/plugins/*` through the `t3code://` handler (`ElectronProtocol.ts:208-242`) by proxying it to the backend, keeps the CSP unchanged but adds more fork code to a file that upstream edits. Both modes use the same client loader code. Hosted `app.t3.codes`, relay and mobile are out of scope per #23.

### 6. What breaks on upstream bumps

- **React minor and patch.** Nothing. Bundles contain no React code and call the host's React. A **React major** breaks plugins exactly where it breaks app code. The startup rebuild (cache key includes the Tonicode version) plus `plugin_check` reports this as a per-plugin error with **Fix with agent** (#24). The `react/jsx-runtime` contract (`jsx`, `jsxs`, `Fragment`) has been stable since React 17.
- **A component renamed, removed or with changed props.** This is the most likely breakage, since upstream edits `components/ui` often. The bundle still builds, because CJS shims are not checked against names. `plugin_check` type errors catch it after the version-change rebuild. Without that typecheck, a missing export reaches React as `undefined` and fails at render, inside the view's error boundary.
- **Token or utility rename in `index.css`** (for example a removed `--color-*` or `@utility`). Tailwind skips unknown classes silently, so the build passes and the view loses styling. Because plugins compile against the shipped `index.css`, renamed tokens simply stop matching. `plugin_preview` layout warnings are the only signal, so the authoring skill should prefer components over raw color classes.
- **Tailwind version bump.** No drift: the server compiler and `@tailwindcss/vite` come from the same catalog entries (`pnpm-workspace.yaml:63-65,81`). Keep it that way. Do not pin the plugin toolchain separately the way bb does (`bb:toolchain.ts:24-29`).
- **Desktop CSP refactor upstream.** The one-line `ElectronProtocol.ts` change can conflict on merge. Cover it with a fork test that asserts the loopback source is present.

### Fork footprint

- **Upstream files touched:** `apps/server/package.json` (3 dependencies), `scripts/lib/cli-external-packages.ts` (2 prefixes), `scripts/build-desktop-artifact.ts` (Windows binary packages, if not picked up automatically), `apps/server/src/server.ts` (one route layer, near `:917`), `apps/desktop/src/electron/ElectronProtocol.ts` (one CSP source).
- **New fork-owned code:** the server build service (esbuild + Tailwind + scoping, roughly bb's `build-plugin-app.ts` without the migration warnings) and the web runtime and loader module.
- **Placement mount points** belong to the placement and slot tickets.

## Main risk

**Packaging the two native toolchains (esbuild, Tailwind oxide) into the Windows desktop build.** They must be staged for win32-x64, kept outside ASAR where they spawn or `dlopen` binaries (compare `scripts/build-desktop-artifact.ts:987-1030`), and must work on locked-down airgapped machines where antivirus may quarantine an unsigned `esbuild.exe`. If any of this fails, no plugin view renders at all. Prove it first: a spike that builds one TSX file plus its CSS inside an installed Windows build, before anything else. `esbuild-wasm` is the fallback for the bundler. Oxide has no equally documented WASM fallback, so a token-splitting candidate extractor passed to `compile().build()` would be the plan B, at some loss of accuracy.

## Not checked

- `node_modules` was not installed in this checkout, so the `@reference`-plus-`@tailwind utilities` input, the CJS shim interop and the `compile()` signature were checked against docs and bb's code, not run.
- How the desktop packager treats esbuild and oxide today (whether they are hoisted, unpacked or signed).
- The exact Electron and Chromium CSP behaviour for `http://127.0.0.1:*` from a custom secure scheme.
