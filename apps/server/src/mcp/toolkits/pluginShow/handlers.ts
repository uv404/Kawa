import {
  isPluginEnabledForProject,
  isPluginVisibleInThread,
  OrchestratorMcpFailure,
  pluginViewPlacements,
} from "@t3tools/contracts";
import { PLUGIN_SHOW_MAX_INPUT_BYTES } from "@t3tools/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as PluginHost from "../../../plugins/PluginHost.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { PluginShowToolkit } from "./tools.ts";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const layer = McpToolAccess.toLayer(PluginShowToolkit, {
  plugin_show: McpToolAccess.readsAsCaller(({ pluginId, viewId, input }) =>
    Effect.gen(function* () {
      const plugins = yield* (yield* PluginHost.PluginHost).list();
      const plugin = plugins.find((candidate) => candidate.id === pluginId);
      if (plugin === undefined) {
        return yield* invalid(
          `No plugin "${pluginId}". Plugins: ${plugins.map(({ id }) => id).join(", ") || "none"}.`,
        );
      }
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const thread =
        scope.thread === undefined
          ? null
          : yield* (yield* Orchestrator.OrchestratorV2)
              .getThreadShell(scope.thread.threadId)
              .pipe(Effect.orElseSucceed(() => null));
      if (!isPluginVisibleInThread(plugin, scope.thread?.threadId)) {
        return yield* invalid(`Plugin "${pluginId}" is another thread's draft.`);
      }
      if (!isPluginEnabledForProject(plugin, thread?.projectId)) {
        return yield* invalid(`Plugin "${pluginId}" is turned off for this project.`);
      }
      if (plugin.manifest === undefined) {
        return yield* invalid(`Plugin "${pluginId}" failed to load: ${plugin.error ?? "unknown"}`);
      }
      const view = plugin.manifest.views?.find((candidate) => candidate.id === viewId);
      if (view === undefined) {
        const views = plugin.manifest.views?.map(({ id }) => id).join(", ") || "none";
        return yield* invalid(`Plugin "${pluginId}" has no view "${viewId}". Views: ${views}.`);
      }
      if (!view.placements.includes("chat")) {
        return yield* invalid(
          `View "${viewId}" does not allow chat. Add "chat" to its placements in plugin.json.`,
        );
      }
      if (!pluginViewPlacements(plugin, view).includes("chat")) {
        return yield* invalid(
          `View "${viewId}" is not shown in chat: the user turned that off in Settings > Plugins.`,
        );
      }
      const json =
        input === undefined
          ? undefined
          : yield* encodeJson(input).pipe(Effect.mapError(() => invalid("input must be JSON.")));
      if (
        json !== undefined &&
        new TextEncoder().encode(json).byteLength > PLUGIN_SHOW_MAX_INPUT_BYTES
      ) {
        return yield* invalid(
          `input is over ${PLUGIN_SHOW_MAX_INPUT_BYTES} bytes. Pass an id and let the view load the rest.`,
        );
      }
      return {
        pluginView: { pluginId, viewId, ...(input === undefined ? {} : { input }) },
        message: "Shown to the reader above your reply. Don't describe the view.",
      };
    }),
  ),
});
