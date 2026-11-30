import { OrchestratorMcpFailure, PluginPreviewInput } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PluginHost from "../../../plugins/PluginHost.ts";
import * as PluginPreview from "../../../plugins/PluginPreview.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    PluginHost.PluginHost,
  ],
};

const PluginId = Schema.String.annotate({
  description: "The pluginId from plugin_list, or the one plugin_draft returned.",
});

// Writes only a folder this thread owns, so it acts as the caller like its other tools.
const PluginDraftTool = Tool.make("plugin_draft", {
  ...shared,
  description:
    "Start or reopen this thread's draft of a Tonicode plugin. Returns the folder to write it in (a copy of the kept plugin with this id, if any), the pluginId to pass to the other plugin tools, and the guide to building it. A draft shows only in this thread until the user keeps it.",
  parameters: Schema.Struct({
    pluginId: Schema.String.annotate({ description: 'Kebab-case id, such as "team-board".' }),
  }),
  success: Schema.Struct({ pluginId: Schema.String, folder: Schema.String, guide: Schema.String }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const PluginCheckTool = Tool.make("plugin_check", {
  ...shared,
  description:
    "Check a Tonicode plugin after editing it: plugin.json, view and server builds, declared server methods, agent tools, dependencies, file paths. Returns a text report, one line per error or warning naming the field or file. Fix them all.",
  parameters: Schema.Struct({ pluginId: PluginId }),
  success: Schema.Struct({
    folder: Schema.String,
    errors: Schema.Int,
    warnings: Schema.Int,
    report: Schema.String,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const PluginReloadTool = Tool.make("plugin_reload", {
  ...shared,
  description:
    "Rebuild a plugin and restart its server code. Saves already reload it; use this when its server code is stuck.",
  parameters: Schema.Struct({ pluginId: PluginId }),
  success: Schema.Struct({ error: Schema.optional(Schema.String) }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const PluginCallTool = Tool.make("plugin_call", {
  ...shared,
  description:
    "Call a method that a plugin's server entry returns, as its views do, and get the result. Use it to test server code.",
  parameters: Schema.Struct({
    pluginId: PluginId,
    method: Schema.String,
    input: Schema.optional(Schema.Unknown),
  }),
  success: Schema.Struct({ result: Schema.Unknown }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const PluginPreviewTool = Tool.make("plugin_preview", {
  description:
    "Render an installed plugin view in a declared placement at the given width and height in CSS pixels. Read the accessibility snapshot, console and view errors, failed data calls and layout warnings from the text report. The screenshot appears in the thread for the user.",
  parameters: PluginPreviewInput,
  success: Schema.Struct({
    report: Schema.String,
    htmlRender: Schema.optionalKey(
      Schema.Struct({
        attachmentId: Schema.String,
        title: Schema.String,
        height: Schema.Number,
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    PluginPreview.PluginPreview,
  ],
})
  .annotate(Tool.Title, "Preview a plugin view")
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const PluginToolkit = Toolkit.make(
  PluginDraftTool,
  PluginCheckTool,
  PluginReloadTool,
  PluginCallTool,
  PluginPreviewTool,
);
