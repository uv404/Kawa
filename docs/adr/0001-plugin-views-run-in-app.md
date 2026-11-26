# Plugin views run in the app window, not in a sandbox

Plugin views are React components rendered inside Tonicode's own window with the app's component library and theme, wrapped in an error boundary, even though the agent writes most of them. We chose this over sandboxed iframes (how `html_render` works) because views need the real components, drag and drop across the app, and to stay cheap when many are always on (home widgets, status items). Tonicode is an internal tool for one trusted team, so full trust is acceptable.

## Consequences

An error boundary catches thrown errors, not hangs: an agent-written view with an infinite loop freezes the window. Safe mode and crash detection on the next start are the way out, and the agent's check loop (`plugin_check` → `plugin_reload` → `plugin_preview`) is meant to catch problems before the user sees them.
