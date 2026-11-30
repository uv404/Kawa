import { OrchestratorMcpFailure, type PluginError } from "@t3tools/contracts";
import { PLUGIN_AUTHORING_GUIDE } from "@t3tools/shared/pluginAuthoring";
import * as Effect from "effect/Effect";

import * as PluginCheck from "../../../plugins/pluginCheck.ts";
import * as PluginHost from "../../../plugins/PluginHost.ts";
import * as PluginPreview from "../../../plugins/PluginPreview.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { PluginToolkit } from "./tools.ts";

const failure = (error: PluginError) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: error.message,
  });

export const layer = McpToolAccess.toLayer(PluginToolkit, {
  plugin_draft: McpToolAccess.actsAsCaller(({ pluginId }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "plugin_draft");
      const host = yield* PluginHost.PluginHost;
      const draft = yield* host
        .createDraft(thread.threadId, pluginId)
        .pipe(Effect.mapError(failure));
      return { ...draft, guide: PLUGIN_AUTHORING_GUIDE };
    }),
  ),
  plugin_check: McpToolAccess.reads(({ pluginId }) =>
    Effect.gen(function* () {
      const host = yield* PluginHost.PluginHost;
      const { folder, findings } = yield* host.check(pluginId).pipe(Effect.mapError(failure));
      return {
        folder,
        errors: findings.filter((finding) => finding.level === "error").length,
        warnings: findings.filter((finding) => finding.level === "warning").length,
        report: PluginCheck.formatFindings(findings),
      };
    }),
  ),
  plugin_reload: McpToolAccess.writesWithCapability(({ pluginId }) =>
    Effect.gen(function* () {
      const host = yield* PluginHost.PluginHost;
      const info = yield* host.reload(pluginId).pipe(Effect.mapError(failure));
      return info.error === undefined ? {} : { error: info.error };
    }),
  ),
  plugin_call: McpToolAccess.writesWithCapability(({ pluginId, method, input }) =>
    Effect.gen(function* () {
      const host = yield* PluginHost.PluginHost;
      const result = yield* host
        .call({ pluginId, method, ...(input === undefined ? {} : { input }) })
        .pipe(Effect.mapError(failure));
      return { result };
    }),
  ),
  plugin_preview: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "plugin_preview");
      const preview = yield* PluginPreview.PluginPreview;
      return yield* preview
        .preview(input, thread.threadId)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
    }),
  ),
});
