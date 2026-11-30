import { isPluginVisibleInThread, type PluginInfo } from "@t3tools/contracts";
import { resolvePluginAgentTool } from "@t3tools/shared/t3McpToolPresentation";

/**
 * The view a plugin declared in `toolCallDisplays` for a call of its own agent tool, from the
 * calling thread's draft of it when there is one, as the call itself ran.
 */
export function pluginToolCallDisplay(
  plugins: ReadonlyArray<PluginInfo>,
  toolName: string | null | undefined,
  threadId: string | undefined,
): { readonly pluginId: string; readonly viewId: string } | undefined {
  const agentTool = resolvePluginAgentTool(toolName);
  if (agentTool === undefined) return undefined;
  const candidates = plugins.filter(
    (plugin) =>
      plugin.manifest?.id === agentTool.pluginId && isPluginVisibleInThread(plugin, threadId),
  );
  const plugin =
    candidates.find((candidate) => candidate.draftThreadId !== undefined) ?? candidates[0];
  const display = plugin?.manifest?.toolCallDisplays?.find(
    (entry) => entry.tool === agentTool.tool,
  );
  if (plugin === undefined || display === undefined) return undefined;
  if (!plugin.manifest?.views?.some((view) => view.id === display.view)) return undefined;
  return { pluginId: plugin.id, viewId: display.view };
}
