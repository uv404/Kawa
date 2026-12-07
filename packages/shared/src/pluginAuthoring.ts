/**
 * How to build a Tonicode plugin, returned by `plugin_draft` so an agent reads it only when it
 * starts one. Model-facing text: change it with the plugin evals in `evals/mcp-tool-use`.
 */
export const PLUGIN_AUTHORING_GUIDE = `# Building a Tonicode plugin

A draft shows only in this thread until the user keeps it. Pass the returned pluginId to every plugin tool.

## Steps

1. Write plugin.json and the files it names in the returned folder (reference below).
2. Run plugin_check. Done when it reports "No errors or warnings."
3. Run plugin_call on each server method a view or agent tool uses, including every connector call. Done when each returns real data.
4. Run plugin_preview for each placement the view allows, with no input, at its real size (side-panel 400×700, chat 720×480, page 1100×800, home-widget 360×200, status-item 240×32). Done when every report shows "None." under View errors, Console errors and warnings, Failed data calls and Layout warnings.
5. Show a chat view with plugin_show, and tell the user the draft stays in this thread until they keep it (Pin, or Settings > Plugins > Keep).

Fix and repeat a step until it is done; read reports as text, never the screenshot.

## plugin.json

{ "id": "<folder name>", "name": "...", "description": "...", "version": "1.0.0",
  "server": "server/index.ts",
  "views": [{ "id": "board", "title": "Board", "icon": "<lucide name>", "entry": "views/Board.tsx", "placements": ["chat", "side-panel"] }],
  "agentTools": [{ "name": "add_card", "description": "One line.", "input": { "type": "object", "properties": {}, "required": [] } }],
  "commandPaletteActions": [{ "id": "refresh", "title": "Refresh board" }],
  "connectors": ["<connector id>"], "mcpServers": ["<server name>"], "skills": ["<id>-<name>"],
  "toolCallDisplays": [{ "tool": "add_card", "view": "card-row" }],
  "codeFenceRenderers": [{ "languages": ["mermaid"], "view": "diagram" }],
  "pendingInteractions": [{ "renderer": "pick", "view": "pick-form" }],
  "workflows": ["workflows/review.ts"],
  "settings": [{ "key": "team", "title": "Team", "type": "text", "default": "core" }], "settingsView": "<view id>" }

Only "id", "name", "description" and "version" are required. Agent tools and palette actions call the server method of the same name. "skills" lists Claude Code skills the plugin needs: ship each as skills/<id>-<name>/SKILL.md, or name a connector's skill connector-<connector id>; Settings > Plugins offers to install a missing one. "toolCallDisplays" shows calls of the plugin's own agent tools in chat with one of its views, which gets input { input, output, status }; if the view fails, the default row shows. "codeFenceRenderers" shows fenced code blocks of those languages in assistant messages with one of its views, which gets input { code, language, status } with status "streaming", "closed" or "unclosed", updating as the reply streams; if the view fails, the plain code block shows. "settings" fields (text, number, boolean, or select with "options") show in the plugin's section of Settings > Plugins, with "settingsView" below them; server code reads the saved values with await api.settings().

A brand renames and restyles the app on devices that pick it in Settings > Appearance: "brand": { "name": "Kawa", "logo": "brand/logo.svg", "favicon": "brand/favicon.svg", "theme": "brand/theme.json", "fonts": [{ "family": "Zen Maru Gothic", "file": "brand/zen-maru-gothic-400.woff2", "weight": 400 }] }. Every path is a file in the plugin folder, never a URL. "logo" is an SVG that reads at 16 px; "favicon" defaults to it. "theme" is a theme file as Settings > Appearance exports it: { "name", "appearance": "light", "canvas", "accent", "colors", "variants": { "dark": { ... } } }, with both light and dark. "themes" optionally lists more theme files the brand offers in the theme picker, such as ["brand/sumi.json"]; "theme" stays the default. Fonts are .woff2, .woff, .ttf or .otf files the plugin may ship. A brand changes only the name, logo, favicon, default theme and fonts.

## Server code

\`export default (api) => ({ method: async (input, { progress }) => result })\`, run in a worker thread.
- api.storage.plugin / .project(id) / .thread(id): get, set, delete, keys, readFile, writeFile, listFiles, fileUrl. Large data goes in storage files; return a fileUrl, not the data.
- api.publish(channel, value) pushes to views that use useChannel(channel).
- api.settings() returns each declared setting's saved value, or its default.
- api.connectors.fetch(id, path, init) calls a connector's API; the host adds the credential. api.mcp.tools(server, { projectId }) and api.mcp.call(server, tool, args, { projectId }) call MCP servers; pass the projectId a view sends to reach that project's servers too. api.tonicode.projects(), threads(), issues(), pullRequests() read the app's data; each thread has id, projectId, title, branch, worktreePath, archived and status (idle, or its latest run's status such as running, waiting, completed or failed).
- api.on(name, handler) handles "thread.created", "thread.deleted" and "turn.finished"; list them in plugin.json "events" so they arrive even when nothing of the plugin is open.
- api.spawn(...) starts processes that are stopped with the plugin; use it for every child process.
- Agent tools get progress(text) and threadId, and stop after 3 minutes; longer work belongs in a workflow.
- To ask the user mid-tool: await api.ui.requestInput({ threadId, rendererId: "pick", title, payload, timeoutMs }) shows the "pendingInteractions" view for that renderer above the composer, with props { input, submit(value), cancel() } (input.payload is yours, under 16 KB). It resolves { status: "submitted", value }, { status: "cancelled" } or { status: "timedOut" } (default 10 minutes); waiting does not count toward the 3 minutes.
- Workflows: list files from the plugin folder in plugin.json "workflows" (write them like any T3 workflow; the t3-workflows skill covers the format). While the plugin is on they run as "<id>/<name>". await api.workflows.start({ name, input, threadId, idempotencyKey }) starts one by its short name and returns { runId }; threadId lists the run in that thread. api.workflows.signal({ runId, wait, value }) or ({ name, channel, value }) wakes your own runs. Turning the plugin off starts no new runs; running ones go on and can be stopped.
- Prefer, in order: the shared runtime and api, Node built-ins, then an npm package (with package-lock.json, pure JavaScript, small node_modules).

## Views

A view default-exports a React component with props { call, fetchFile, input }. call(method, input) runs a server method. input is undefined outside chat, so render well with none, and show a loading state while data loads.
- Shared imports: react, react/jsx-runtime, react-dom, tonicode (useChannel, useRefresh), tonicode/ui, lucide-react, recharts, and @dnd-kit/core, /sortable, /utilities, /modifiers. Other browser dependencies must be installed inside the plugin; app-internal imports and undeclared host dependencies fail plugin_check with an alternative.
- tonicode/ui includes Button, Badge, Input, Table, Tabs/TabsList/TabsTrigger/TabsContent, Select, Combobox, Dialog, AlertDialog, Menu, Tooltip, Collapsible, NumberField, InputGroup, Kbd, ColorHueSlider, ColorSaturationValuePlane, Skeleton, Spinner, Empty, Alert and ChartContainer. Reuse their look and variants.
- Compose a data grid from Table with view-owned sorting, filtering and column widths. Compose a board from dnd-kit/sortable with PointerSensor and KeyboardSensor (sortableKeyboardCoordinates), plus ordinary buttons for moving cards between columns. No separate grid or board library is shared.
- Keep one DndContext inside one view. Cross-view drag and drop and drag and drop inside chat placement are unsupported. Use explicit actions there. File drops are opt-in: preventDefault and stopPropagation in your own onDragOver/onDrop, then read event.dataTransfer.files. The host does not attach plugin-target drops to the composer.
- DialogPopup, MenuPopup and TooltipPopup portal outside the view container. Handle shortcuts only on focused view elements, use Escape to dismiss the top overlay, and avoid document/window keyboard listeners.
- Views can be narrow: use container queries, min-w-0 and an owned overflow region. Use a compact dedicated view for status-item placement. Calendar, QR generation, command-palette and virtualized list APIs, and the app router/editor/markdown/office renderers are not shared. Page large lists on the server and keep each response/render bounded to a few hundred rows.
- Show loading, empty, error and disconnected states with Skeleton/Spinner, Empty and Alert. Plugin-authored copy stays in its authored language; app controls follow the user's app language.
- The kitchen-sink fixture demonstrates shared libraries, a sortable board, filter/sort/resize table, file drops, states, and dialog/menu/tooltip portals from widgets and status items. Kept plugins rely on the shared export names; upstream library updates must preserve the compatibility snapshot.
- Host layout: import { useLayout } from "tonicode" inside a mounted view. It returns mode (classic/grid), focusedPart, parts, and openThread({ threadId, environmentId?, part? }), focusPart(part), showPart(part), hidePart(part). The default environment is this view's environment and the default target is the focused part. Grid parts are t1, t2, t3, t4; classic uses main. Commands return { ok: true, part } or { ok: false, reason } (missing-part, hidden-part, no-visible-chat, classic-part, view-hidden). Check the result and tell the user the actual recipient. A hidden view cannot issue commands. These commands select existing threads and change local layout; they do not start agent work.
- Style with the app's Tailwind classes and var(--…) tokens so light and dark both work.
- Charts: Recharts 3 inside ChartContainer with a height class (h-40), config colours var(--chart-1) … var(--chart-5), series as fill="var(--color-<key>)".
`;
