import {
  OrchestratorMcpFailure,
  PluginMarketplaceAction,
  PluginMarketplaceResult,
} from "@t3tools/contracts";
import { Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PluginDistribution from "../../../plugins/PluginDistribution.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Also what `t3 plugin` calls, so the CLI and agents share one path.
const PluginMarketplaceTool = Tool.make("plugin_marketplace", {
  description:
    "The team's Tonicode plugin marketplace (a git repo; main is current). status lists its plugins and updates; check fetches main; set changes its URL; install, update (to main's version, up or down) and publish (pushes publish/<id>-<version> and opens a merge request) change things, so only when the user asks.",
  parameters: PluginMarketplaceAction,
  success: PluginMarketplaceResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    PluginDistribution.PluginDistribution,
  ],
})
  .annotate(Tool.Title, "Plugin marketplace")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

export const PluginMarketplaceToolkit = Toolkit.make(PluginMarketplaceTool);
