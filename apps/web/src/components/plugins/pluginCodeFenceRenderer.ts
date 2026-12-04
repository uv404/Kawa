import {
  isPluginEnabledForProject,
  isPluginVisibleInThread,
  type PluginInfo,
  type ProjectId,
} from "@t3tools/contracts";

/**
 * The view a plugin declared in `codeFenceRenderers` for a fence language, from the thread's
 * draft of a plugin when there is one. Plugins that are off are skipped so another can claim it.
 */
export function pluginCodeFenceRenderer(
  plugins: ReadonlyArray<PluginInfo>,
  language: string,
  threadId: string | undefined,
  projectId: ProjectId | undefined,
): { readonly pluginId: string; readonly viewId: string } | undefined {
  const key = language.toLowerCase();
  const matches = plugins.flatMap((plugin) => {
    if (!isPluginVisibleInThread(plugin, threadId)) return [];
    if (!isPluginEnabledForProject(plugin, projectId)) return [];
    const renderer = plugin.manifest?.codeFenceRenderers?.find((entry) =>
      entry.languages.some((claimed) => claimed.toLowerCase() === key),
    );
    if (renderer === undefined) return [];
    if (!plugin.manifest?.views?.some((view) => view.id === renderer.view)) return [];
    return [
      { pluginId: plugin.id, viewId: renderer.view, draft: plugin.draftThreadId !== undefined },
    ];
  });
  const match = matches.find((candidate) => candidate.draft) ?? matches[0];
  return match && { pluginId: match.pluginId, viewId: match.viewId };
}
