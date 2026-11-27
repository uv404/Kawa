# Tonicode

Tonicode is an internal fork of T3 Code that adds plugins and generative UI. Base terms (environment, project, thread, turn, provider, checkpoint) are defined in [docs/internals/00_glossary.md](docs/internals/00_glossary.md); this file only adds Tonicode's own.

## Language

**Plugin**:
A folder of code that adds capabilities to Tonicode: agent tools, UI in slots, skills, drivers. Usually written by the agent, not by hand.
_Avoid_: extension, addon, mod

**Draft plugin**:
A plugin the agent is building inside one thread and has not been kept yet. It is visible only in that thread; keeping it makes it a normal plugin, discarding or deleting the thread removes it.
_Avoid_: generated view, artifact

**Shared plugin folder**:
One folder the whole team can reach (an SMB share) that holds plugins to install. Installing copies a plugin into your own plugins; sharing copies yours out. No versions or approvals.
_Avoid_: marketplace, registry, store

**View**:
A piece of UI a plugin provides (a kanban, a quota meter, an activity feed). Written once, shown in any placement it fits.
_Avoid_: widget, component, panel

**Placement**:
Where a view is shown: chat, side panel tab, page, home widget, or status item. The user can move a view between placements.
_Avoid_: slot, location

**Slot**:
A place where a plugin adds something that is not a view: tool-call display, command palette action, plugin settings section. Plugins add; they never replace built-in UI.
_Avoid_: extension point, hook (for UI)

**Connector**:
An external system a plugin uses. An **API connector** is a shared definition (base URL, auth method, and a skill holding what the agent learned about the API) plus each user's own credential; the API is explored once, later users only add their credential. An **MCP connector** names a server from the MCP server list.
_Avoid_: integration, API plugin

**MCP server list**:
The one list of MCP servers that Claude Code and Tonicode share, stored in Claude Code's own config and managed from Tonicode's Settings.
_Avoid_: MCP config, MCP registry

**Pin**:
Adding a view from chat to another placement so it stays. Only views can be pinned; pinning a draft keeps it. A one-off `html_render` picture is made live (turned into a draft view) first.
_Avoid_: save, bookmark

**Skill scope**:
Where a Claude Code skill lives: **user** (`~/.claude/skills`, yours in every project) or **project** (`<repo>/.claude/skills`, shared through git). Claude Code finds and loads both; plugins install skills to user scope only.

**Plugin workflow**:
A workflow (T3 Code's durable workflow engine) shipped by a plugin, for work longer than an agent tool's time limit. Plugin server code can start runs and signal them.
_Avoid_: job, background task

**Plugin storage**:
Key-value data plus a files folder that a plugin keeps at plugin, project or thread scope. Never exported; thread-scope data is deleted with its thread.

**Safe mode**:
Starting Tonicode with every plugin turned off, so a broken plugin can be disabled or removed.

**Issue-tracker driver**:
The code that connects Tonicode to one issue tracker (Linear, itsaplan, ...). A plugin can contribute one.
_Avoid_: issue-tracker provider (**provider** means a coding agent)
