---
name: test-t3-app
description: Test T3 Code's web and desktop UI through its built-in Browser panel against isolated development state. Use for browser verification, browser pairing recovery, and test fixtures. Use test-t3-mobile for native mobile verification.
---

# Test T3 web and desktop

Use T3's built-in Browser panel for verification. Follow the recovery steps
below before declaring it unavailable. Do not install or switch to another
automation system. For native mobile testing, use
[test-t3-mobile](../test-t3-mobile/SKILL.md).

## Start the app

Reuse this task's isolated dev server. Otherwise run
`vp run dev --no-seed --home-dir .t3` from the repository root and retain its
terminal session. The same command works in Windows PowerShell. Read the actual
ports and pairing URL from the dev-runner output. Never use live user data or
set `VITE_HTTP_URL` or `VITE_WS_URL`.

Test with meaningful project and thread data. Read
[references/sqlite-fixtures.md](references/sqlite-fixtures.md) only when
inspecting or seeding SQLite. Stop the test server before direct fixture writes.

## Drive agent turns for free

Do not spend a paid model to see a turn render. `vp run dev` registers the
`Replay (dev)` provider, which replays recorded turns with simulated streaming
through the real adapter and orchestration. Its models are scenarios:
`showcase` covers thinking, a plan, tool calls, an approval, and markdown.
Press `Ctrl+Alt+Shift+R` for a picker (GNOME takes that key for screen
recording), call `window.t3dev.replay("showcase")`
with `preview_evaluate`, or run
`node apps/server/src/bin.ts thread start --base-dir .t3 --provider devReplay --model showcase <project> "go"`.
When the test needs real provider behavior, use that provider's cheapest
model, such as Haiku for Claude or Luna for Codex.

## Use the Browser panel

Call `preview_status`. If no tab can be automated, call `preview_open`, including
when status reports `available: false` or `tabId: null`. Status can report
unavailable simply because no tab exists yet; opening a tab needs no user action.
Stop verification and explain the blocker only if the tools are absent or
`preview_open` reports unavailable or fails.

Navigate to the complete startup pairing URL once with `preview_navigate`.
If the token was consumed or expired, run
`node apps/server/src/bin.ts pair --base-dir .t3` for a fresh one. Keep using
the same tab.

## Verify from text

1. Call `preview_snapshot` with `includeImage: false` and `checkLayout: true`.
   Read `accessibilityTree` for labels, roles, and states, and `layoutWarnings`
   for possible overflow, overlapping content, and clipped text. An empty list
   means the check found no warnings. An absent field means the check was unavailable.
2. Use `preview_act` with `locator: "aria-ref=<ref>"` from the latest tree.
   Take a fresh snapshot after navigation or a state change. If the tree was
   truncated before the control, use a read-only `preview_evaluate` to find its
   role, label, and state, then use those attributes in a `preview_act` locator.
   Use console and network entries to investigate unexpected behavior.
3. For a Settings smoke check, open Settings through its locator, toggle a
   named switch, and read its new state. Reload the current Settings URL with
   `preview_navigate` and confirm the same state. Report the
   setting, before and after states, and any layout warnings.

When the user asks for a screenshot, take a separate snapshot with
`save: true` and `includeImage: false`. Share the returned `screenshotPath`
with the user.

## Verify and retain

Exercise the affected flow and report the observed state and layout warnings.
Keep the server, state, and panel available while the user inspects or iterates.
An assistant turn ending is not teardown. Stop only processes you started,
using retained terminal sessions or captured PIDs.

When sharing is requested, start with `vp run dev --share` and give the user
a fresh complete pairing URL that you have not consumed. Keep other credentials
out of screenshots, commits, and replies.
