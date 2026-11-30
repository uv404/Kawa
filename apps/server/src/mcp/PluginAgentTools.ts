import type { PluginInfo } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { McpSchema } from "effect/ai";

import * as PluginHost from "../plugins/PluginHost.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";

/** `<pluginId>__<name>`: the MCP name of a plugin's agent tool. */
const agentToolName = (pluginId: string, tool: string) => `${pluginId}__${tool}`;

/** Every agent tool of the plugins that are on, keyed by MCP name. */
export const activeAgentTools = (plugins: ReadonlyArray<PluginInfo>) =>
  new Map(
    plugins.flatMap((plugin) =>
      plugin.disabled || !plugin.manifest
        ? []
        : (plugin.manifest.agentTools ?? []).map(
            (tool) => [agentToolName(plugin.id, tool.name), { pluginId: plugin.id, tool }] as const,
          ),
    ),
  );

const text = (value: string, isError = false) =>
  new McpSchema.CallToolResult({ isError, content: [{ type: "text", text: value }] });

/**
 * Runs one plugin agent tool for a thread caller. Progress the tool reports goes to
 * `notifyProgress` with the caller's progress token, when the caller sent one.
 */
export const callAgentTool = Effect.fn("PluginAgentTools.callAgentTool")(function* (
  pluginId: string,
  tool: string,
  payload: unknown,
  notifyProgress: (
    progressToken: string | number,
    progress: number,
    message: string,
  ) => Effect.Effect<void>,
) {
  const scope = yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext);
  if (Option.isNone(scope) || scope.value.thread === undefined) {
    return text("Plugin agent tools can be called only from a thread.", true);
  }
  const host = yield* PluginHost.PluginHost;
  const request = yield* McpSchema.McpRequestContext;
  const progressToken = request.requestMetadata?.["progressToken"];
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let step = 0;
  const onProgress =
    typeof progressToken === "string" || typeof progressToken === "number"
      ? (message: string) => {
          step += 1;
          runFork(notifyProgress(progressToken, step, message));
        }
      : undefined;
  return yield* host.callAgentTool({ pluginId, tool, input: payload ?? {} }, onProgress).pipe(
    Effect.map((value) => text(value === undefined ? "Done." : JSON.stringify(value))),
    Effect.catch((error) => Effect.succeed(text(error.message, true))),
  );
});
