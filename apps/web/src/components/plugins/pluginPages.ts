import { isPluginEnabledForProject, type PluginInfo, type ProjectId } from "@t3tools/contracts";

export function getPluginPages(plugins: ReadonlyArray<PluginInfo>, projectId: ProjectId | null) {
  return plugins.flatMap((plugin) => {
    const { manifest } = plugin;
    if (!manifest || !isPluginEnabledForProject(plugin, projectId)) return [];
    return (manifest.views ?? [])
      .filter((view) => view.placements.includes("page"))
      .map((view) => ({
        pluginId: plugin.id,
        pluginName: manifest.name,
        viewId: view.id,
        title: view.title,
        icon: view.icon,
      }));
  });
}

export function pluginPageLink(
  { pluginId, viewId }: { pluginId: string; viewId: string },
  projectId: ProjectId | null,
) {
  return {
    to: "/plugins/$pluginId/$viewId" as const,
    params: { pluginId, viewId },
    search: projectId === null ? {} : { projectId },
  };
}
