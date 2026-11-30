import {
  isPluginEnabledForProject,
  type PluginInfo,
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

const describeViews = (plugin: PluginInfo) =>
  (plugin.manifest?.views ?? [])
    .map((view) => `${view.id} [${pluginViewPlacements(plugin, view).join(", ")}]`)
    .join(", ") || "no views";

const callerThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread =
    scope.thread === undefined
      ? null
      : yield* (yield* Orchestrator.OrchestratorV2)
          .getThreadShell(scope.thread.threadId)
          .pipe(Effect.orElseSucceed(() => null));
  return { scope, thread };
});

export const layer = McpToolAccess.toLayer(PluginShowToolkit, {
  plugin_list: McpToolAccess.readsAsCaller(({ pluginId }) =>
    Effect.gen(function* () {
      const plugins = yield* (yield* PluginHost.PluginHost).list();
      const { scope, thread } = yield* callerThread;
      return {
        plugins: plugins
          .filter(
            (plugin) =>
              isPluginVisibleInThread(plugin, scope.thread?.threadId) &&
              (pluginId === undefined || plugin.id === pluginId),
          )
          .map((plugin) => ({
            pluginId: plugin.id,
            name: plugin.manifest?.name ?? plugin.id,
            description: plugin.manifest?.description ?? "",
            status:
              plugin.manifest === undefined
                ? `failed to load: ${plugin.error ?? "unknown"}`
                : plugin.safeMode
                  ? "off: safe mode is on"
                  : plugin.disabled
                    ? "turned off"
                    : !isPluginEnabledForProject(plugin, thread?.projectId)
                      ? "turned off for this project"
                      : plugin.draftThreadId !== undefined
                        ? "this thread's draft"
                        : "on",
            views: (plugin.manifest?.views ?? []).map((view) => ({
              viewId: view.id,
              title: view.title,
              placements: [...pluginViewPlacements(plugin, view)],
            })),
            agentTools: (plugin.manifest?.agentTools ?? []).map(
              (tool) => `${plugin.id}__${tool.name}`,
            ),
          })),
      };
    }),
  ),
  plugin_show: McpToolAccess.readsAsCaller(({ pluginId, viewId, input }) =>
    Effect.gen(function* () {
      const plugins = yield* (yield* PluginHost.PluginHost).list();
      const { scope, thread } = yield* callerThread;
      const plugin = plugins.find((candidate) => candidate.id === pluginId);
      if (plugin === undefined) {
        const installed = plugins
          .filter((candidate) => isPluginVisibleInThread(candidate, scope.thread?.threadId))
          .map((candidate) => `${candidate.id} (views: ${describeViews(candidate)})`)
          .join("; ");
        return yield* invalid(`No plugin "${pluginId}". Installed: ${installed || "none"}.`);
      }
      if (!isPluginVisibleInThread(plugin, scope.thread?.threadId)) {
        return yield* invalid(`Plugin "${pluginId}" is another thread's draft.`);
      }
      if (plugin.safeMode) {
        return yield* invalid(`Safe mode is on: no plugin runs until the user turns it off.`);
      }
      if (!isPluginEnabledForProject(plugin, thread?.projectId)) {
        return yield* invalid(`Plugin "${pluginId}" is turned off for this project.`);
      }
      if (plugin.manifest === undefined) {
        return yield* invalid(`Plugin "${pluginId}" failed to load: ${plugin.error ?? "unknown"}`);
      }
      const view = plugin.manifest.views?.find((candidate) => candidate.id === viewId);
      if (view === undefined) {
        return yield* invalid(
          `Plugin "${pluginId}" has no view "${viewId}". Views: ${describeViews(plugin)}.`,
        );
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
