# Plugins

Plugins add UI and capabilities, and the agent writes most of them. Vocabulary is in the [glossary](./00_glossary.md#plugins).

## Plugins add; they never replace built-in UI

Plugins contribute views in placements and additions in slots, next to the built-in UI. They cannot replace the composer, thread list, or message rendering. A replaceable core component has to be rewritten into a pluggable form, and every upstream change to it then conflicts with forks that merge upstream often. Adding needs only a small mount point at each placement.

Wrapping (a plugin takes over a part but renders the built-in one inside it) stays available for a specific part if a real need appears.

## Views run in the app window, not in a sandbox

Plugin views are React components rendered in the app's own window with its component library and theme, inside an error boundary. Sandboxed iframes (how `html_render` works) were rejected because views need the real components, drag and drop across the app, and to stay cheap when many are always on (home widgets, status items). This is full trust, acceptable only where every plugin comes from a trusted team.

A view shares the host's React through `globalThis.__tonicodePluginRuntime`, so the server builds it with those modules left out. Bundling a second React breaks hooks in a way that only shows at runtime.

An error boundary catches thrown errors, not hangs: a view with an infinite loop freezes the window. Safe mode and crash detection on the next start are the way out, and the agent's text-only check loop is meant to catch problems before the user sees them.
