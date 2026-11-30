import { OrchestratorMcpFailure, PluginPreviewInput } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as PluginPreview from "../../../plugins/PluginPreview.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const PluginPreviewTool = Tool.make("plugin_preview", {
  description:
    "Render an installed plugin view in a declared placement at the given width and height in CSS pixels. Read the accessibility snapshot, console and view errors, and failed data calls from the text report. The screenshot appears in the thread for the user.",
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

export const PluginToolkit = Toolkit.make(PluginPreviewTool);
