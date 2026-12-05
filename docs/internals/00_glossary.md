# Glossary

Shared vocabulary across T3 Code. Architecture and lifecycle constraints belong in the
[architecture](./01_architecture.md).

## Workspace and conversation

| Term           | Meaning                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------- |
| Environment    | One running server and the machine, credentials, workspace access, and state it owns.             |
| Client         | A web, desktop, or mobile UI connected to an environment. The desktop app can also host a server. |
| Project        | An environment-local workspace record rooted at a directory.                                      |
| Workspace root | The project's base filesystem directory on the environment.                                       |
| Worktree       | A separate Git checkout a thread can use instead of the project's main checkout.                  |
| Thread         | The durable conversation and work history for a project. Survives provider process exits.         |
| Turn           | One user-to-agent cycle (a run). Provider work can end before checkpoint and diff work settles.   |
| T3 home        | The base data directory. Runtime state normally lives under its `userdata` directory.             |

## Orchestration

| Term                    | Meaning                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------- |
| Command                 | A request to change domain state. Accepting it means intent committed, not that side effects finished.    |
| Event                   | A persisted fact produced by a command.                                                                   |
| Orchestrator            | The service that serializes commands and decides their events from current state, without I/O.            |
| Projection / read model | A persisted view of current state, committed in the same transaction as the events that change it.        |
| Command receipt         | A durable record of a command's result, used to make retries idempotent.                                  |
| Outbox effect           | Side-effect intent committed with the events, such as starting a provider turn or capturing a checkpoint. |
| Effect worker           | The worker that runs outbox effects after commit and feeds their results back as commands.                |

## Providers and checkpoints

| Term              | Meaning                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Provider          | The agent runtime T3 Code controls, such as Codex or Claude Code.                                            |
| Driver            | The integration for a provider kind.                                                                         |
| Provider instance | One configured provider, with its own settings and lifecycle. Multiple instances can use the same driver.    |
| Adapter           | The boundary translating a provider's native protocol into T3 Code operations and events.                    |
| Session           | The provider runtime attached to a thread. A session can be stopped and resumed without deleting the thread. |
| Runtime mode      | The thread's permission policy. See [permission modes](../user/permission-modes.md).                         |
| Interaction mode  | How the agent approaches the task, such as planning. Separate from permission policy.                        |
| Checkpoint        | A saved workspace state used for diffs and restore, stored as a hidden Git ref.                              |

## Plugins

| Term                 | Meaning                                                                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin               | A folder of code that adds views, slot additions, agent tools, connectors, skills, or workflows. Usually written by the agent. See [plugins](./18_plugins.md).       |
| Plugin manifest      | A plugin's `plugin.json`: what the plugin adds, declared so the app can list and check it without running code. Code implements each entry under the same name.      |
| Plugin id            | A plugin's kebab-case name, equal to its folder name and never changed once kept. Storage, pins and installs are keyed by it.                                        |
| Plugin worker        | The worker thread a plugin's server code runs in, one per plugin. Ending it stops a hung or over-time plugin without stopping the app.                               |
| Draft plugin         | A plugin the agent is building in one thread and has not been kept. Visible only in that thread; deleting the thread removes it.                                     |
| View                 | A piece of plugin UI, written once and shown in any placement it allows.                                                                                             |
| Placement            | Where a view shows: chat, side panel tab, page, home widget, or status item. The user can move a view between allowed placements.                                    |
| Pin                  | Adding a view from chat to another placement. Only views can be pinned; pinning a draft keeps it.                                                                    |
| Slot                 | A place a plugin adds something that is not a view: tool-call display, command palette action, settings section.                                                     |
| Connector            | An external system a plugin uses. An API connector is a shared definition plus each user's own credential; an MCP connector names a server from the MCP server list. |
| Connector definition | A connector's shareable `connector.json` (type `api` or `mcp`) and its skill, kept apart from plugins. Holds no credentials.                                         |
| MCP server list      | The one list of MCP servers shared with Claude Code, stored in Claude Code's config.                                                                                 |
| Skill scope          | Where a Claude Code skill lives: user (`~/.claude/skills`) or project (`<repo>/.claude/skills`). Plugins install skills to user scope only.                          |
| Plugin storage       | Key-value data and files a plugin keeps at plugin, project, or thread scope. Never exported; thread data is deleted with its thread.                                 |
| Plugin workflow      | A workflow shipped by a plugin, for work longer than an agent tool's time limit.                                                                                     |
| Marketplace          | The one team Git repo (GitLab) plugins are installed and updated from. Its main branch is the current version of every plugin; rollback is a revert.                 |
| Publish              | Sending a plugin to the marketplace as a merge request with a changed `version`; merging publishes it.                                                               |
| Safe mode            | Starting with every plugin off, so a broken plugin can be disabled or removed.                                                                                       |
| Brand                | A plugin's in-window name, logo, favicon, default theme and fonts. Kawa shows until a device picks another.                                                          |
