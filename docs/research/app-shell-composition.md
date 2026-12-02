# How the app shell is composed, and what assumes one thread per window

Research for [uv404/tonicode#99](https://github.com/uv404/tonicode/issues/99) (map: #98). Base: `origin/main` at `5fbd0882ec`. All paths are under `apps/web/src/` unless stated. Read-only survey: nothing was run.

## Answer

The shell is one fixed tree: root hosts, then `CommandPalette` → `AppSidebarLayout` (thread sidebar) → the `_chat` layout, which renders **exactly one** `ThreadRouteView` → `ChatView` for the thread in the URL. Everything else a thread owns (composer, timeline, terminal drawer, right panel with diff/preview/files/plugin/side-chat tabs) is rendered **inside** that `ChatView`.

`ChatView` itself is already parameterized by props (`environmentId`, `threadId`), and the data layer is per-thread (atom family per thread, stores keyed by thread key). A second live `ChatView` already exists in production: the **side chat** in the right panel (`embedded` mode). So rendering four chats is not blocked by data or subscriptions. It is blocked by about a dozen **window-level singletons** that assume "the thread" = "the URL thread" or "the one non-embedded ChatView": the shared composer handle, window keyboard/paste/focus listeners, the diff panel, drafts, thread find, navigation, notifications, and command routing.

Cost of four views is moderate: four thread streams (fewer on desktop, where running threads are already streamed), four virtualized timelines, four TipTap editors, ~200 hooks per `ChatView` instance.

## 1. Composition today

### Route tree (`routes/`, TanStack file routes, `routeTree.gen.ts`)

- `__root.tsx:187-243` mounts app-lifetime hosts (dialogs, coordinators, `RunningThreadKeepAlive` on desktop at `:196`), then `appShell` = `<CommandPalette><AppSidebarLayout><Outlet/></AppSidebarLayout></CommandPalette>` (`:212-219`).
- `_chat.tsx:12-31` is the chat layout. It resolves **one** `shownTarget` from the URL (`useShownThreadRouteTarget`, `hooks/useShownThreadRouteTarget.ts:18-31`) and renders one `ThreadRouteView` (`_chat.tsx:21`). Modal pages (Settings, Usage) render over it while the thread stays mounted inert (`:27`, `background` prop).
- Thread routes are empty: `_chat.$environmentId.$threadId.tsx:5` and `_chat.draft.$draftId.tsx:5` are `component: () => null`; the layout owns `ChatView` so draft promotion keeps one instance mounted.
- Other leaves: `_chat.index.tsx` (home), `_chat.plugins.$pluginId.$viewId.tsx` (plugin `page` placement, `:24-65`), `_chat.issues`, `_chat.pull-requests`, `_chat.workflows`, `_chat.usage`, `_chat.settings.*`, `_chat.linked.$via…`, plus `threads.$environmentId.$threadId.tsx` (redirect), `projects.$projectKey`, `pair`, `guest`, `welcome`.

### Sidebar

- `components/AppSidebarLayout.tsx:420-510`: `SidebarProvider` → `Sidebar` → `ThreadSidebar` (`:498`), plus window-level command registrations (`registerWorkspaceFocusCommands :177`, `registerThreadUndoCommands :234`, `registerAppShellCommands :296`).
- `components/Sidebar.tsx` (~3.8k lines) highlights the shown thread (`:1025`), and `readRouteThreadKey` (`:921-929`) is used for traversal and actions (`:1646, :1695, :2249, :2324`). Plugin `status-item` views mount at `:3831`.

### ChatView and what it contains

- `components/ThreadRouteView.tsx:58-248` decides between draft / server / missing / unreachable and renders `ChatView` (`:177-233`), unkeyed so thread switches reuse one instance (`:52-56`).
- `components/ChatView.tsx` (4360 lines): props at `:442-462` (`environmentId`, `threadId`, `routeKind`, optional `embedded`). It renders the header, `MessagesTimeline` (LegendList-virtualized, `chat/MessagesTimeline.tsx`), `ChatComposer` (`:3884`, 4210-line `chat/ChatComposer.tsx`), plugin home widgets (`:3836`), `ChatTerminalDrawers` (`:4243`), `ChatRightPanel` (`:4259-4323`), `ThreadVisitWatermark` (`:4335`), `PreviewSessionSync` (`:4357`).
- Right panel: tabs per thread in `rightPanelStore.ts` (`byThreadKey`, `:181`); content dispatch in `chat/RightPanelSurfaceContent.tsx` — preview (`:101`), terminal (`:112`), diff (`:123`), pull-request, plugin (`:242`), thread/side-chat (`:252-262`).
- Terminal: `chat/ChatTerminalDrawers.tsx:36-41` keeps drawers mounted for up to `MAX_HIDDEN_MOUNTED_TERMINAL_THREADS = 10` recent threads (`ChatView.logic.ts:114`), per `ChatView` instance.
- Browser/preview: DOM `<webview>` elements (`browser/HostedBrowserWebview.tsx:406`), per-thread tab state.

### Plugin placements (contract `packages/contracts/src/plugin.ts:15-21`)

Five placements, each a fixed mount point; there are no free-form "slots" in the contract today.

| Placement     | Mounted at                                                             |
| ------------- | ---------------------------------------------------------------------- |
| `chat`        | `chat/TimelineAssistantRows.tsx:433` (from `plugin_show` tool results) |
| `side-panel`  | `chat/RightPanelSurfaceContent.tsx:242` (right panel tab)              |
| `page`        | `routes/_chat.plugins.$pluginId.$viewId.tsx:45` (full route)           |
| `home-widget` | `ChatView.tsx:3836` (`PluginHomeWidgets`)                              |
| `status-item` | `Sidebar.tsx:3831` (`SidebarPluginStatusItems`)                        |

`PluginViewPanel` (`components/plugins/PluginViewPanel.tsx:98-106`) takes `environmentId`, `projectId`, `pluginId`, `viewId`, `shown`, `input` — **no thread ref and no host callback** to open a thread anywhere (relevant to the map's open question about a plugin driving the layout).

## 2. Existing precedent for more than one chat

The side chat is a full second `ChatView` rendered at the same time as the main one (`chat/SideThreadPane.tsx:209-218`). It works because three things are switched off for it:

1. It gets its **own composer handle**: `<ComposerHandleContext value={null}>` (`SideThreadPane.tsx:211`), so `ChatView` falls back to a local ref (`ChatView.tsx:557`).
2. `BackgroundThreadContext` is `true` (`SideThreadPane.tsx:209`; meaning documented at `chat/backgroundThread.ts:3-7`), which stands down global listeners in `ChatView` (`:1806`), `ChatComposer` (`:1150`), `OpenInPicker`, `AssistantSelectionToolbar`, `ComposerPendingUserInputPanel`, `useComposerStash`.
3. `embedded` disables window-scope behaviour: keyboard shortcuts attach to the `[data-side-chat-pane]` element instead of `window` (`chat/useChatShortcuts.ts:147-161`), no paste capture (`ChatView.tsx:3027`), no focus-on-open (`:2298-2304`), no window-focus refocus (`:2307-2349`), no right panel of its own (`:1161-1165, :4258`), no proactive panels (`:2167-2169`), no snap-shot focus (`:2011`), no desktop menu actions (`:3013`).

So "embedded" = "a chat that is not the window's chat". A grid needs **four chats that are each the window's chat while focused**, which is neither mode today.

## 3. Everything that assumes one active thread per window

Grouped by kind. "Route" = reads `environmentId/threadId/draftId` from the URL (`router.state.matches.at(-1).params` or `useParams`).

### Route params

- `hooks/useThreadRouteTarget.ts:10-24` — the one source; `_chat.tsx:14` renders one target.
- `ThreadRouteView.tsx:88-103, 167-218` — draft → server promotion handoff (key carry-over and `<Navigate>` redirect) is route-driven. A draft not on the URL has no promotion path.
- `ChatView.tsx:968-1020` (parent / fork / linked-thread links), `:1251`, `:2740`, `ChatComposer.tsx:1993-2000` (stash restore "open") — all `navigate()` the window to a thread or page, i.e. they replace the URL thread, not the pane's.
- `ChatView.tsx:631-641` — assistant citations come from `location.href` and only apply when they match this view's thread (OK per-pane, but one URL carries one citation).

### Composer state and drafts

- **Shared composer handle (blocker).** `CommandPalette.tsx:343-346` creates one `ComposerHandleContext` ref for the whole shell. Every non-embedded `ChatView` uses it (`ChatView.tsx:557`) and `ChatComposer` binds it with `useImperativeHandle` (`ChatComposer.tsx:3320`). With four composers the ref points at whichever mounted last. Consumers: palette return focus (`CommandPalette.tsx:392-415`), palette thread-context insert, `files/FileBrowserPanel.tsx:23`, type-to-focus and composer chords (`useChatShortcuts.ts:88-95, 103`), paste capture (`usePasteToFocusComposer.ts:15-40`).
- Drafts themselves are keyed per thread / draft id (`composerDraftStore.ts`, 4933 lines) — fine. But `getPromotedDraftRedirect` is consumed only by the route view (above).
- Each keystroke calls `setPrompt` (`ChatComposer.tsx:1738`) on the single zustand store; `ChatView` (11) + `ChatComposer` (20) selectors re-run per instance — ~124 cheap selector runs per keystroke with four views, re-renders only where the value changed.

### Keybindings and commands

- `useChatShortcuts.ts:147-161`: a non-embedded `ChatView` attaches capture `keydown` on **`window`**. Four instances = four handlers each running the same chord against its own thread (e.g. terminal toggle, new thread, find). Gate is only `enabled && !backgroundThread` (`ChatView.tsx:2952`).
- Route-scoped command scopes read the URL thread at key time: `shortcuts/chatRouteCommands.ts:56-60` (new thread, preview), `shortcuts/commandPaletteCommands.ts:44-47, 71` (terminal/preview context), `AppSidebarLayout.tsx:138-150` (`readRoutePanelsOpen`).
- Desktop menu actions `rightPanel.toggle/close/toggleMaximized` subscribe per `ChatView` (`ChatView.tsx:3011-3025`) — four would all toggle.
- `thread.previous/next` and `thread.jump.N` (`packages/contracts/src/keybindings.ts:11-42`, `keybindings.ts:305-306`) navigate the URL thread.

### Focus

- `useFocusComposerOnThreadOpen` (`ChatView.tsx:2298`) and the window `focus` listener (`:2307-2349`) each grab focus for their own composer — four views race.
- F6 workspace focus (`lib/workspaceFocus.ts:99-106`) remembers last focus per **area name** (`lastFocused: Map<string, HTMLElement>`); every `ChatView` registers area `"conversation"` (`ChatView.tsx:787`) and terminals `"terminal"` (`ThreadTerminalDrawer.tsx:1585`), so four panes collide in one map slot and in the F6 order.
- `getShortcutContext().composerFocus` (`ChatView.tsx:2924-2926`) checks the focused element's test id, not which pane owns it.

### Scroll

- Timeline positions are keyed by thread (`chat/timelineScrollAnchoring.ts:131-147`, capped at 100) — per-pane OK for distinct threads; two panes on the same thread would fight over one entry.
- Diff scroll restore is keyed by scope (`diffs/useCodeViewScrollRestore.ts:15`) — OK.

### Websocket / thread subscriptions

- Thread detail is one atom per thread key with `idleTTL 0` (`packages/client-runtime/src/state/threads.ts:1283-1300`): mounted consumers share one `subscribeThread` stream (`:1086`), cache kept 5 min (`threadRetention.ts:1`). **Not a blocker**; four distinct threads = four streams.
- Shell subscription is per environment, shared by all views.
- Desktop already mounts every **running** thread's stream (`state/threads.ts:85-135`, `components/desktop/RunningThreadKeepAlive.tsx:5-8`), so a grid of running threads adds no streams there.
- `ThreadRouteView.useOpenThreadFamily` (`ThreadRouteView.tsx:38-50`) pins an off-shell (older settled) thread's family only for the route thread; a pane showing an older thread would need the same.

### Per-thread stores that are actually window-singletons

- **Diff panel (blocker).** `DiffPanel.tsx:265` reads `useThreadRouteRef()` instead of a prop; `RightPanelSurfaceContent.tsx:123-129` passes no thread. A diff tab in a non-URL pane would diff the URL thread.
- **Plugin side views in a draft** filter by URL `threadId` (`RightPanelTabs.tsx:375-379`).
- **Thread find**: "Find is open in at most one thread" (`chat/threadFindStore.ts:26`), retained for the route thread by `_chat.tsx:45-47`.
- Right panel `pendingMaximizeThreadKey` (`rightPanelStore.ts:182`) is one value.
- Terminal drawers are per `ChatView` with up to 10 hidden threads each (`ChatTerminalDrawers.tsx:76`), so four panes could each hold terminals for the same threads; xterm instances are not shared across instances.
- Thread overlays are dropped when the route thread changes (`appInit.tsx:241-255`).
- Already correct per pane: right panel tabs, terminal UI state, diff selection, composer drafts are all `byThreadKey`; `ThreadVisitWatermark` takes a prop (`chat/ThreadVisitWatermark.tsx:24-27`).

### Window chrome, notifications, toasts

- Window title names the URL thread (`appInit.tsx:135-160, 207`).
- Thread notifications close/suppress for the URL thread only (`ThreadNotificationCoordinator.tsx:99-110`); screen-reader announcements likewise (`BackgroundThreadAnnouncer.tsx:23-31`). Threads visible in other panes would still notify as "background".
- Thread-scoped toasts filter by the URL thread (`components/ui/toast.tsx:469-480, 577-583, 737`).
- Reopen-closed-view (`ReopenClosedViewShortcut.tsx:84-90`), desktop web-link opening into the thread's browser (`desktop/DesktopWebLinkCoordinator.tsx:173, 219`), dev replay (`DevReplayHost.tsx:36`).

### Command palette

- Palette actions target `useHandleNewThread()`'s active thread = URL thread (`CommandPalette.tsx:517-527`, `hooks/useHandleNewThread.ts:518-530`), and `CommandPaletteThreadActions.tsx` / `CommandPaletteThreadItems.tsx:183` act on or navigate to one thread.
- Palette close returns focus to the single composer handle (`CommandPalette.tsx:405-414`).

### Layout assumptions

- `ChatView` sizes itself from **viewport** media queries, not its container: `RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY = "(max-width: 980px)"` (`rightPanelLayout.ts:1`, used `ChatView.tsx:765-768`). No container queries in `ChatView`/`ChatComposer`/`MessagesTimeline`. A quarter-window pane on a wide screen renders the wide layout (inline right panel, full header).
- `ThreadRouteView` wraps `ChatView` in `SidebarInset` with `h-dvh` (`ThreadRouteView.tsx:238-241`); header assumes the window title bar inset (`reserveTitleBarControlInset`, `ChatView.tsx:478`).

## 4. Cost of rendering four chat views

Estimates from code structure, not measurements.

| Cost                                 | One view today                                                                                             | Four views                | Notes                                                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thread streams (`subscribeThread`)   | 1                                                                                                          | 4                         | 0 extra on desktop if all four are running (keep-alive). Server per-subscriber cost is bounded windows + deltas (`docs/internals/16_performance-regressions.md:17-30`). |
| Shell / env / provider subscriptions | shared                                                                                                     | shared                    | No change.                                                                                                                                                              |
| React hook calls per instance        | ~200 (`ChatView`) + ~126 (`ChatComposer`) + ~45 (`MessagesTimeline`)                                       | ×4                        | Mount cost ~4× a thread switch; steady-state only the streaming pane re-renders.                                                                                        |
| Timeline DOM                         | virtualized (LegendList)                                                                                   | ×4 viewports              | Bounded by visible rows, not history length.                                                                                                                            |
| TipTap editors                       | 1 (+1 per side chat)                                                                                       | 4                         | Each holds a ProseMirror view.                                                                                                                                          |
| Window listeners                     | ~5 per non-embedded instance (`useChatShortcuts` ×2, paste ×2, focus)                                      | ~20                       | Each fires on every keydown; also a correctness problem (above).                                                                                                        |
| Terminal drawers                     | ≤1 shown + ≤10 hidden                                                                                      | up to 4 shown + 40 hidden | Each hidden one keeps xterm + a terminal session subscription.                                                                                                          |
| Store selectors per keystroke        | ~31                                                                                                        | ~124                      | O(1) lookups; low.                                                                                                                                                      |
| Memory                               | one long-lived `ChatView` closure chain (see `docs/internals/10_web-ui.md` "Handlers in large components") | ×4                        | The documented closure-retention risk scales per mounted instance.                                                                                                      |

Desktop's single window already pays for streaming all running threads, so the marginal grid cost there is mostly **render and DOM** (four timelines + four composers + optional four right panels), not wire.

## 5. Blockers (no design recommendations)

1. **One composer handle per shell** (`CommandPalette.tsx:343-346`, `ChatView.tsx:557`). Four non-embedded composers overwrite each other's handle.
2. **Window-scope listeners per `ChatView`** (`useChatShortcuts.ts:147-161`, `usePasteToFocusComposer.ts`, focus listeners `ChatView.tsx:2298-2349`, desktop menu `:3011-3025`). Only on/off exists (`embedded` / `BackgroundThreadContext`); there is no "focused pane" notion.
3. **`DiffPanel` reads the URL thread** (`DiffPanel.tsx:265`), as does draft plugin filtering (`RightPanelTabs.tsx:375`).
4. **Drafts and promotion are route objects** (`ThreadRouteView.tsx:88-218`); a new thread started in a pane has no redirect path.
5. **Thread-changing actions navigate the window** (`ChatView.tsx:968-1020`, `ChatComposer.tsx:1993`, sidebar, palette, `thread.*` keybindings) — nothing addresses "this pane".
6. **Route-read command scopes and coordinators** (`chatRouteCommands.ts`, `commandPaletteCommands.ts`, `AppSidebarLayout.tsx:138`, notifications, toasts, title, find) define "the active thread" as the URL thread.
7. **Viewport-based layout** (`rightPanelLayout.ts:1`, `ChatView.tsx:765-768`) — panes cannot adapt to their own width.
8. **F6 focus areas collide by name** (`lib/workspaceFocus.ts:100`, `ChatView.tsx:787`).
9. **Plugin views get no thread and no host API** (`PluginViewPanel.tsx:98-106`), so a plugin view cannot ask to open a thread in a chat part.

Not blockers: per-thread data streams, per-thread stores keyed by thread key, the timeline virtualizer, and the side chat's existing two-`ChatView` path.
