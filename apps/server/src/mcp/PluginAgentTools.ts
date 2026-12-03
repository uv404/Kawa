import type { PluginAgentTool, PluginInfo, ProjectId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { McpSchema } from "effect/ai";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";

import * as PluginHost from "../plugins/PluginHost.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";

export interface AgentToolEntry {
  /** The plugin key: its id, or a draft's `<id>@<threadId>`. */
  readonly pluginId: string;
  readonly tool: PluginAgentTool;
  readonly draftThreadId?: string;
  readonly disabledIn?: ReadonlyArray<ProjectId>;
}

/**
 * Every agent tool of the plugins that are on, by MCP name `<id>__<name>`. MCP names cannot hold a
 * draft key, so a draft shares its kept plugin's names and each call picks by the caller's thread.
 */
export const activeAgentTools = (plugins: ReadonlyArray<PluginInfo>) => {
  const tools = new Map<string, Array<AgentToolEntry>>();
  for (const plugin of plugins) {
    if (plugin.disabled || plugin.safeMode || !plugin.manifest) continue;
    for (const tool of plugin.manifest.agentTools ?? []) {
      const name = `${plugin.manifest.id}__${tool.name}`;
      const entry: AgentToolEntry = {
        pluginId: plugin.id,
        tool,
        ...(plugin.draftThreadId === undefined ? {} : { draftThreadId: plugin.draftThreadId }),
        ...(plugin.disabledIn?.length ? { disabledIn: plugin.disabledIn } : {}),
      };
      tools.set(name, [...(tools.get(name) ?? []), entry]);
    }
  }
  return tools as ReadonlyMap<string, ReadonlyArray<AgentToolEntry>>;
};

/** The caller thread's own draft of the tool, else the kept plugin's; drafts stay in their thread. */
export const entryForThread = (
  entries: ReadonlyArray<AgentToolEntry> | undefined,
  threadId: string | undefined,
) =>
  entries?.find((entry) => entry.draftThreadId !== undefined && entry.draftThreadId === threadId) ??
  entries?.find((entry) => entry.draftThreadId === undefined);

interface Caller {
  readonly threadId?: string | undefined;
  readonly projectId?: ProjectId | undefined;
}

/** `entryForThread`, unless the plugin is turned off in the caller thread's project. */
export const entryForCaller = (
  entries: ReadonlyArray<AgentToolEntry> | undefined,
  { threadId, projectId }: Caller,
) => {
  const entry = entryForThread(entries, threadId);
  return projectId !== undefined && entry?.disabledIn?.includes(projectId) ? undefined : entry;
};

const callerOf = (scope: McpInvocationContext.McpInvocationScope | undefined): Caller => ({
  threadId: scope?.thread?.threadId,
  projectId: scope?.projectId,
});

/** The thread and project of the MCP request this fiber serves, read synchronously for EnabledWhen. */
export const caller = (): Caller => {
  const fiber = Fiber.getCurrent();
  return callerOf(
    fiber && Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext),
  );
};

const text = (value: string, isError = false) =>
  new McpSchema.CallToolResult({ isError, content: [{ type: "text", text: value }] });

/**
 * Runs one plugin agent tool for a thread caller. Progress the tool reports goes to
 * `notifyProgress` with the caller's progress token, when the caller sent one.
 */
export const callAgentTool = Effect.fn("PluginAgentTools.callAgentTool")(function* (
  entries: () => ReadonlyArray<AgentToolEntry> | undefined,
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
  const thread = scope.value.thread;
  const entry = entryForCaller(entries(), callerOf(scope.value));
  if (entry === undefined) return text("This tool is no longer available.", true);
  const host = yield* PluginHost.PluginHost;
  const request = yield* McpSchema.McpRequestContext;
  const progressToken = request.requestMetadata?.["progressToken"];
  const toolUseId = request.requestMetadata?.["claudecode/toolUseId"];
  const sessions = yield* Effect.serviceOption(McpProviderSessions.McpProviderSessions);
  // Claude includes its native call id here but omits MCP progress text from its SDK stream.
  const relay =
    Option.isSome(sessions) && typeof toolUseId === "string" && toolUseId.length > 0
      ? (message: string) =>
          sessions.value.reportToolProgress({
            threadId: thread.threadId,
            providerSessionId: thread.providerSessionId,
            toolUseId,
            message,
          })
      : undefined;
  const hasProgressToken = typeof progressToken === "string" || typeof progressToken === "number";
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let step = 0;
  const onProgress =
    hasProgressToken || relay !== undefined
      ? (message: string) => {
          step += 1;
          runFork(
            Effect.all(
              [
                hasProgressToken ? notifyProgress(progressToken, step, message) : Effect.void,
                relay?.(message) ?? Effect.void,
              ],
              { discard: true },
            ),
          );
        }
      : undefined;
  return yield* host
    .callAgentTool(
      {
        pluginId: entry.pluginId,
        tool: entry.tool.name,
        input: payload ?? {},
        threadId: scope.value.thread.threadId,
      },
      onProgress,
    )
    .pipe(
      Effect.map((value) => text(value === undefined ? "Done." : JSON.stringify(value))),
      Effect.catch((error) => Effect.succeed(text(error.message, true))),
    );
});
