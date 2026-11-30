import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as PluginDistribution from "../../../plugins/PluginDistribution.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { PluginMarketplaceToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(PluginMarketplaceToolkit, {
  // Installing runs plugin code on this machine and publishing pushes its plugin: the owner's call.
  plugin_marketplace: McpToolAccess.writesOwnerWork("install or publish plugins", (action) =>
    Effect.gen(function* () {
      const distribution = yield* PluginDistribution.PluginDistribution;
      return yield* distribution
        .marketplace(action)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
    }),
  ),
});
