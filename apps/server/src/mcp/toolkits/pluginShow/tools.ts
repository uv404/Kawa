import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { PLUGIN_SHOW_MAX_INPUT_BYTES, PLUGIN_SHOW_TOOL_NAME } from "@t3tools/shared/toolOutput";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as PluginHost from "../../../plugins/PluginHost.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Listing reads only, so read-only sandboxes and plan mode may use it.
const PluginListTool = Tool.make("plugin_list", {
  description:
    "List the Tonicode plugins installed here (a Tonicode plugin is not a Claude Code plugin or mod): each one's pluginId, its views with the placements each allows, and its agent tools. Call it before plugin_show or any plugin tool when you don't already have the exact pluginId and viewId; don't search the file system for them.",
  parameters: Schema.Struct({
    pluginId: Schema.optional(
      Schema.String.annotate({ description: "Only this plugin. Omit to list them all." }),
    ),
  }),
  success: Schema.Struct({
    plugins: Schema.Array(
      Schema.Struct({
        pluginId: Schema.String,
        name: Schema.String,
        description: Schema.String,
        status: Schema.String,
        views: Schema.Array(
          Schema.Struct({
            viewId: Schema.String,
            title: Schema.String,
            placements: Schema.Array(Schema.String),
          }),
        ),
        agentTools: Schema.Array(Schema.String),
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    PluginHost.PluginHost,
    Orchestrator.OrchestratorV2,
  ],
})
  .annotate(Tool.Title, "List plugins")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

// Showing a view changes nothing but the caller's own thread, so read-only sandboxes and plan mode may use it.
const PluginShowTool = Tool.make(PLUGIN_SHOW_TOOL_NAME, {
  description:
    'Show a Tonicode plugin\'s view inline in this thread, above your final reply. The view must allow the "chat" placement; plugin_list gives the pluginId, viewId and placements. Do not describe what the view shows.',
  parameters: Schema.Struct({
    pluginId: Schema.String,
    viewId: Schema.String,
    input: Schema.optional(
      Schema.Unknown.annotate({
        description: `JSON the view receives as its \`input\` prop, at most ${PLUGIN_SHOW_MAX_INPUT_BYTES} bytes.`,
      }),
    ),
  }),
  success: Schema.Struct({
    pluginView: Schema.Struct({
      pluginId: Schema.String,
      viewId: Schema.String,
      input: Schema.optional(Schema.Unknown),
    }),
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    PluginHost.PluginHost,
    Orchestrator.OrchestratorV2,
  ],
})
  .annotate(Tool.Title, "Show plugin view")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const PluginShowToolkit = Toolkit.make(PluginListTool, PluginShowTool);
