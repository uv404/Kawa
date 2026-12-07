# Plugins

Plugins add UI and capabilities, and the agent writes most of them. Vocabulary is in the [glossary](./00_glossary.md#plugins).

## Plugins add; they replace built-in UI only at a declared extension point

Plugins contribute views in placements and additions in slots, next to the built-in UI. They cannot replace the composer, thread list, or message rendering. A replaceable core component has to be rewritten into a pluggable form, and every upstream change to it then conflicts with forks that merge upstream often. Adding needs only a small mount point at each placement.

A plugin may replace built-in UI only where a declared extension point allows it, and only what that point names. The brand is the first: a team gives its fork its own identity (the shipped Kawa brand), and a brand supplies the in-window name, logo, favicon, default theme, fonts and a limited vocabulary. Vocabulary applies to standalone labels, with the translated built-in label as fallback. Each extension point reads data from `plugin.json` through a few reading points (`brand.ts` in the web app), so upstream changes to the components around them still merge, and turning the plugin off, safe mode, or the device's own choice returns exactly the built-in UI.

Wrapping (a plugin takes over a part but renders the built-in one inside it) stays available for a specific part if a real need appears.

## A brand is data, picked per device, and on by default only for Kawa

A brand is a `brand` block in `plugin.json` naming local files: an SVG logo, a favicon, a theme file in the format the theme library imports, and font files. Airgapped machines cannot fetch anything, so `plugin_check` rejects URLs and theme CSS that loads remote files, and the server serves only the files a kept plugin's brand names. The plugin list carries URLs, not file contents, because it is pushed again on every plugin change.

Which brand shows is client state per device, like the theme: one resolver (`brand.logic.ts`) takes the plugin list, the device's choice and safe mode. Only the plugin Tonicode ships (Kawa, seeded into the plugins folder on first start) applies to a device that never chose; any other brand needs a pick, so installing a plugin never rebrands someone by surprise. A seed marker keeps a deleted Kawa deleted, and Settings → Appearance restores it. Agents cannot change a device's brand in v1: there is no server relay to devices, and the theme MCP tools keep working.

The brand's theme joins the published themes, so the theme library lists and selects it with no second theme mechanism, and it stands in for "system" only while the device has no theme choice of its own. Fonts load as `FontFace` objects from bytes, which the desktop's font CSP allows without a URL, and set `--font-sans` in a stylesheet so the user's own font still wins. The last active brand (name, logo and favicon as data URLs, theme id) is cached so a start paints it before connecting.

Vocabulary changes standalone labels and the default composer hint. It never rewrites rendered sentences or translation hashes. The closed term set is in the brand schema; locale and base-language overrides fall back to the brand's default text, then the translated built-in label. Nouns carry explicit plural forms because Kawa's irregular words cannot be derived from English suffixes. `brand.logic.ts` owns resolution so switching brands, disabling a plugin and safe mode share the same fallback.

Bundled plugin upgrades compare installed files with the previous seed fingerprints. A local edit or deletion survives subsequent builds, and a changed manifest makes the whole plugin user-owned. Empty markers from older builds can migrate only a recognized shipped Kawa manifest. The marker survives plugin removal so an upgrade cannot undo deletion. Runtime archives carry the same bundled plugin folder beside the executable.

Draft brands are available only to the isolated `plugin_preview` origin. Its route serves the selected brand's validated files, and its page renders the name, logo, theme and fonts before capture. It never changes the device's brand choice or publishes draft brand assets through the ordinary brand route.

## Views run in the app window, not in a sandbox

Plugin views are React components rendered in the app's own window with its component library and theme, inside an error boundary. Sandboxed iframes (how `html_render` works) were rejected because views need the real components, drag and drop across the app, and to stay cheap when many are always on (home widgets, status items). This is full trust, acceptable only where every plugin comes from a trusted team.

A view shares the host's React through `globalThis.__tonicodePluginRuntime`, so the server builds it with those modules left out. Bundling a second React breaks hooks in a way that only shows at runtime.

The shared set (React, `tonicode`, `tonicode/ui`, `lucide-react`, `recharts`, `@dnd-kit/*`) is the plugins' contract with the app: an upstream bump of one of these libraries reaches every kept plugin. The heavy ones load the first time a view imports one; the client reads the runtime lookups in the built source before it runs the view, so the app's own bundle does not grow. Charts use the theme's `--chart-1…5` tokens, which are built on semantic colors, so they follow light, dark and custom themes.

An error boundary catches thrown errors, not hangs: a view with an infinite loop freezes the window. Safe mode and crash detection on the next start are the way out, and the agent's text-only check loop is meant to catch problems before the user sees them.

## Shared UI stays small because every kept plugin uses the app's version

Controls are exported through `pluginUiModule.ts`; app navigation, editor and document-rendering
state stays private. Tables compose the existing table controls with view-owned sorting, filtering
and column widths; boards compose the shared dnd-kit modules. Keeping those recipes in the
kitchen-sink fixture avoids another grid or board dependency that an upstream merge must preserve.
The shared-export compatibility snapshot makes dropped names visible during an upstream update.

A drag context belongs to one mounted view. Cross-view dragging and chat autoscroll have no shared
ownership contract, so v1 uses explicit actions there. Plugin file-drop targets are excluded from
composer attachments. Views opt in to file drops and consume their events. Overlay primitives portal
to the document; views use focused-element keyboard handlers so they do not take over app shortcuts.
Status items use a compact view with portaled controls, while larger views adapt to their container.
Large lists are paged at the source; no host virtualization API is promised to plugins.

The view bundler diagnoses unshared bare imports before they accidentally resolve from the host's
node_modules. A plugin's own installed browser dependencies continue to bundle, while React and
the shared controls always come from the host to preserve hook and theme ownership.

## Safe mode is server state; the crash offer belongs to the window

Safe mode turns every plugin off on the server without changing the saved on/off choices, so the Plugins tab can still turn off or delete the plugin that broke. It starts on with `T3CODE_SAFE_MODE=1`, which the desktop sets for `--safe-mode`. Help › Restart in Safe Mode relaunches with that flag, because a relaunch reaches a window a view has frozen and a renderer action would not.

A looping view freezes the window, not the server, so the window detects it: a localStorage key is set while a view is open and cleared on `pagehide`, which a frozen page never runs. On the next start the key holds every view back until the user answers the safe mode offer.

## The text preview renders in the server browser

`plugin_preview` loads the built web client at an isolated origin in the server's headless browser. The page gets a binding for the selected plugin's view calls, so it can run the plugin's real server methods without an environment session. The preview reuses the app's view loader and styles, and the thread stores the screenshot separately from the model's text report.

## A plugin declares what it adds in `plugin.json`

Views, slots, agent tools, connectors, skills and workflows are listed in the manifest and implemented in code under the same names. The Plugins tab, safe mode, the Pin menu and the agent's tool list all need to know what a plugin adds without running it, and `plugin_check` can then report a declaration without a handler (or the reverse) as text.

## A view in chat is a tool call

The agent places a view in its thread with `plugin_show`, whose small result (plugin, view, and up to 4 KB of JSON `input`) is stored on the thread's tool call like `html_render`'s. The thread needs no new record and the websocket carries nothing new per message; clients turn the stored result into a row, and the view loads like any other placement. The input is capped because every stored tool result shares one metadata budget, so a view that needs more data loads it through its own server code. Pinning the view from chat saves that input in the plugin's settings record, and the view gets it wherever it is placed; a placement that passes its own input, like a tool call display, keeps it.

A plugin can also show calls of its own agent tools with one of its views (`toolCallDisplays`). Only its own: restyling MCP or built-in tools by name would need conflict rules between plugins. The default row is the fallback whenever the view is off, loading, missing or throws, so a broken display never hides what the agent did.

A plugin can render fenced code blocks of the languages it claims in assistant messages (`codeFenceRenderers`), with the plain code block as the same fallback. While a reply streams, only its last markdown block re-renders, so only the open fence's view gets new `code`; the view stays mounted as the fence grows and closes, and gets `status` `streaming`, `closed`, or `unclosed` when the reply ended first. When two plugins claim a language, the thread's draft wins, then the first plugin that is on.

## Plugin server code runs in a worker thread

Each plugin's server code runs in its own worker thread, not in the server's event loop. In the server, a loop in plugin code would freeze every thread and agent, cancel and time limits could not stop it, and reloading would leak modules. A child process per plugin was rejected because every plugin would start its own `node.exe`, which antivirus software on locked-down Windows machines handles badly. Ending a worker does not end processes the plugin started itself, so the plugin API offers a tracked `spawn`. Credentials and storage stay on the main side.

## Live reload trusts a fingerprint, not watch events

One raw recursive `fs.watch` on the plugins folder only marks plugins dirty. After a short debounce, a plugin reloads only if the mtime and size of its source files changed. Watch events repeat on every save, and on Windows they can be lost when the buffer overflows (a null filename, which Effect's `fileSystem.watch` drops, so it is not used here). A null filename rescans everything, and a failed watcher restarts with backoff. The list RPC rescans as well, so a missed event never leaves the list stale. Build output must stay outside the plugins folder, or every build would trigger another.

## Draft state is the folder's location

A draft lives in `plugins/.drafts/<threadId>/<id>/`, and keeping it moves the folder. A flag in `plugin.json` or a database row could disagree with the folder after a crash or a manual copy, and would leak thread ids into exports. Everything else addresses a draft as `<id>@<threadId>`, so a draft copy of a kept plugin gets its own worker, build cache and storage while the kept one keeps running. The copy starts with empty storage rather than reading the kept plugin's; it can never change the kept plugin's data, and its storage is dropped on Keep or Discard. MCP tool names cannot hold that key, so a draft's agent tools share the kept plugin's names and resolve to the draft only in its own thread. Deleting a thread deletes its drafts, and each start removes drafts of threads that no longer exist, so a deletion while the server was down is caught up.

## On/off and origin live in server settings, not the folder

Per-machine plugin records (on/off, whether it came from the marketplace) are one `plugins` key in server settings. `plugin.json` travels with the plugin through exports and the marketplace, so nothing local goes in it. One key, because upstream changes the settings file often. A folder with no record is local and on; deleting a plugin removes its record. A plugin that is off is still listed but builds nothing and refuses view builds and calls, so turning off a broken plugin quiets it. Clients cannot write this key through the settings patch: the plugin RPCs carry their own scope, since turning a plugin on runs its code.

## Plugin settings are plugin data

A plugin's `settings` show as its own section of the Plugins tab and save into its own storage under a reserved key, not server settings: they live and go with the rest of its data (kept on reinstall, gone on delete), and a draft starts from the defaults. Values are checked against the declared type on the main side, and server code reads them with `api.settings()`, which fills in defaults for anything unsaved or no longer valid.

## Export and import leave out every dot file

A zip or folder carries the plugin's files without `node_modules`, symlinks or any name starting with `.`: a plugin's `.npmrc` or `.env` holds tokens on the way out, and an imported zip's own `.npmrc` would point `npm ci` at another registry on the way in. Import unpacks and runs `npm ci --omit=dev --ignore-scripts` in a dot folder under `plugins/`, so the watcher ignores it and moving it into place is one rename. A failed `npm ci` still installs the plugin and shows npm's output as its error, over the build error the missing modules cause.

## The marketplace is a git checkout, and main is current

The team marketplace is one git repo (`marketplace.json` plus `plugins/<id>/`). The server keeps a checkout of it next to the plugin build cache and runs the user's own `git`, so whatever credential helper they already use (Git Credential Manager on Windows) signs in; Tonicode stores no marketplace credential. Install and update copy a plugin folder from main through the same steps as a zip import. Update means "match main" in either direction, so reverting a merge request on main shows as a rollback. Only the URL and each plugin's `fromMarketplace` flag are stored, in the `plugins` settings key; the version comes from `plugin.json`.

Publish pushes `publish/<id>-<version>` and opens the merge request through the source control provider that the checkout's remote resolves to. When that fails, the user still gets GitLab's create-merge-request link, built from the remote URL with any user or token removed. `t3 plugin` calls the `plugin_marketplace` MCP tool on the running server, so the CLI, agents and the Plugins tab share one service.

## Plugin storage has its own database

Key-value storage is in `plugin-storage.sqlite`, not `statev2.sqlite`. Upstream migrates the main database often, so a fork migration there would conflict on merges, and a runaway plugin must not bloat or lock the database the app depends on.

Storage calls run on the main side, keyed by the worker's own plugin id, so a plugin cannot name another plugin's data. File folders for project and thread scopes are named by a hash of the id: thread ids can hold `:` and differ only by case, which Windows folders cannot keep apart.

Data lives as long as what owns it. Deleting a thread or project deletes every plugin's data for it; deleting a plugin deletes all of its data. Installing over a plugin keeps its data, because storage is keyed by id, not by folder.

## Live data reaches only views that are showing

Server code publishes with `api.publish(channel, value)`; a view reads it with `useChannel` from the shared `tonicode` module, or polls with `useRefresh` (30 s floor). Both run only while the view is shown and the window is visible, and the channel subscription drops at once on unmount (`idleTtlMs: 0`), so hidden views cost no wire traffic. The host keeps only each channel's last value and sends it at most four times a second per viewer; a burst collapses into one send. Hooks come from a module rather than view props because React's rules reject hooks passed as values.

`PubSub.publishUnsafe` ignores the sliding strategy and drops the new item when full, so channels publish a void signal and viewers read the last value when they send.

## Agent tools are listed from the manifest and hidden, not removed

Each `agentTools` entry becomes the MCP tool `<pluginId>__<name>` without starting the plugin, so listing tools costs nothing. MCP has no way to remove a tool, so a plugin that is turned off or deleted keeps its registration and fails its visibility check, which also makes calls to it fail as not found. Turning it off for one project hides its tools from that project's threads the same way: `/mcp` resolves the calling thread's project per request. Cancel and the time limit end the plugin's worker, the only way to stop code stuck in a loop, along with what it started through `api.spawn`.

## Forms the agent waits on live on the server, not in the thread

`api.ui.requestInput` shows a form (the plugin's `pendingInteractions` view) above the composer and resolves when the user submits or cancels, or the timeout passes. Pending forms are held in `PluginInteractions` on the server rather than written to the thread: clients subscribe per thread, so a reconnecting or second device sees the same form, and nothing is added to the event log. They are not written to disk, because the tool call waiting on one does not survive a server restart either. The form ends with the plugin's worker (a stopped turn interrupts the wait), and time waiting on the user does not count toward the agent tool time limit, which restarts after the answer. The Cancel button sits outside the view, so a broken view never leaves the agent waiting.

## Plugin workflows stay in the plugin folder and are loaded by the workflow runtime

A plugin lists workflow files in `workflows`; nothing is copied to `~/.t3/workflows`. `PluginWorkflows` gives the workflow runtime the files of plugins that are on (and re-gives them when a plugin's revision changes), and the runtime loads them like the folder's own files, renaming each definition to `<pluginId>/<name>` so plugin code starts it by the short name through `api.workflows`. Turning a plugin off removes its files from that list, but a definition with unfinished runs is kept, as for any update, so those runs go on and can be cancelled; the runtime refuses new starts of a workflow whose plugin is off. `api.workflows.signal` only reaches the plugin's own runs. Schedule and webhook triggers of a kept workflow still fire inside the engine; filter them there if plugins with triggers are turned off with runs going on.

## Connector credentials never reach plugin code

`api.connectors.fetch(id, path, init)` is answered on the main side: the worker sends the request, the host adds the credential from the secret store (`connector-<id>`) and returns status, headers and body. The path is resolved under the connector's `baseUrl` and refused if it leaves that origin or base path, since any other URL would receive the user's credential. `Set-Cookie` and `WWW-Authenticate` are dropped from responses, and a plugin header with the auth header's name is replaced. A plugin may only call connectors it names in `"connectors"`. Each plugin's connector status rides on its entry in the plugin list rather than a stream of its own, so the Connect state in views and Settings follows connect and disconnect at once.

`browser` auth takes a Cookie header the user pastes after signing in at `loginUrl`; a 401 or 403 marks it signed out until they paste a fresh one. Capturing the cookie from the preview browser was left for later.

## Tonicode's own data reaches plugins read-only, through `provideApi`

`api.tonicode.projects()`, `threads({ projectId })`, `issues(input)` and `pullRequests(input)` list what the built-in integrations already show, with their own sign-in, so a plugin needs no connector for them. They are list calls only: nothing a plugin calls can change Tonicode. `PluginHost` cannot depend on the issue and pull request services (they are built later in the server's layer graph), so `PluginData` registers the `tonicode` namespace with `PluginHost.provideApi` when it starts. Answers are JSON-encoded with their contract schemas, because dates and other class values do not survive the structured clone into the worker.

## Skills install into the server's Claude home, only when asked

A plugin lists the skills it needs in `"skills"`. Loading a plugin or connecting a connector never installs one, because a skill steers every Claude thread on the machine. **Install it** in the Plugins tab copies the shipped folder (a connector's `SKILL.md` alone) into the skills folder of the Claude home the server's own Claude runs with, its instance's home path or `CLAUDE_CONFIG_DIR`, so an isolated server never writes the real `~/.claude`. Plugins never write a project's `.claude/skills`, and turning off or deleting a plugin leaves its installed skills in place, since the user may have edited them.

## MCP connectors are names in the shared MCP server list

A plugin lists servers in `"mcpServers"` by their name in Claude Code's config, the same list the Settings MCP servers page edits, and calls them with `api.mcp.tools(server, { projectId })` and `api.mcp.call(server, tool, args, { projectId })`; a project adds its `.mcp.json` and local servers, as it does for Claude Code. Plugin server code does not know which project a call is for, so the view passes it. The launch (with its env and header secrets) is resolved and run on the main side, so the plugin never sees it. One running server per launch serves every call until it sits idle for a few minutes; one that fails or hangs is dropped and started again on the next call. A server missing from the list shows **Needs <name> · Add it** in the view and Settings, which opens the MCP servers page; a server that fails to connect fails that call with text, and the view decides how to show it.

## The authoring guide comes with `plugin_draft`

How to build a plugin is text in `packages/shared/src/pluginAuthoring.ts`, returned by `plugin_draft` rather than installed as a skill. Skills belong to each provider (Claude Code owns its own), while the tool result reaches every provider and costs context only in a thread that starts a draft. The always-loaded agent instructions carry one line: one-off pictures use `html_render`; live or kept UI is a draft plugin.

## Events notify; they never wait

Server code subscribes with `api.on(name, handler)` (`thread.created`, `thread.deleted`, `turn.finished`). The host follows live application events and only posts a message to each subscribed worker: it never waits for a handler, and a handler's result or error stays in the worker, so a slow or broken plugin cannot delay or change Tonicode. `turn.finished` is a run reaching a terminal status; runs are updated again after they end, so recent run ids are de-duplicated. Server code subscribes when it starts, so a plugin lists the events it handles in `"events"` in `plugin.json`, and the host starts its server code to deliver one when nothing of it is running, as it does for agent tools. Each delivery waits for the worker to finish starting, because its `api.on` subscriptions are only known then, and the event stream forks each emit so a slow start holds up nobody.

## Layout ownership stays on the device

The built-in four-thread grid uses stable part ids and stores environment-qualified thread assignments on the device. Sticky focus determines which pane receives sidebar navigation and global chat commands. Draft promotion updates the owning pane independently of the current route. The URL follows the focused conversation, while Settings retains its own route. Missing or archived threads clear only their pane, and disconnected environments keep their assignments.

Plugin views access this boundary through `useLayout` from `tonicode`. Its bounded open, focus, show and hide commands resolve explicit part ids and return the actual recipient. Unknown or hidden targets and a layout with no visible chat return explicit results. Opening an already visible thread focuses its existing pane, preventing competing composers and scroll owners. Classic has one implicit `main` part. Safe mode uses Classic and rejects plugin layout commands. This is a client-owned navigation boundary, so server plugins cannot change another device's layout.
