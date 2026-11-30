import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { PLUGIN_SHOW_MAX_INPUT_BYTES, PLUGIN_SHOW_TOOL_NAME } from "@t3tools/shared/toolOutput";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as PluginHost from "../../../plugins/PluginHost.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Showing a view changes nothing but the caller's own thread, so read-only sandboxes and plan mode may use it.
const PluginShowTool = Tool.make(PLUGIN_SHOW_TOOL_NAME, {
  description:
    'Show a plugin\'s view inline in this thread, above your final reply. The view must list "chat" in its placements in plugin.json. Do not describe what the view shows.',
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

export const PluginShowToolkit = Toolkit.make(PluginShowTool);
