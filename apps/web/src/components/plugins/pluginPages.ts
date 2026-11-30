import {
  isPluginEnabledForProject,
  pluginViewPlacements,
  type PluginInfo,
  type PluginViewPlacement,
  type ProjectId,
} from "@t3tools/contracts";

/** Views of the enabled plugins that show in `placement`. */
export function getPluginViews(
  plugins: ReadonlyArray<PluginInfo>,
  projectId: ProjectId | null,
  placement: PluginViewPlacement,
) {
  return plugins.flatMap((plugin) => {
    const { manifest } = plugin;
    if (!manifest || !isPluginEnabledForProject(plugin, projectId)) return [];
    return (manifest.views ?? [])
      .filter((view) => pluginViewPlacements(plugin, view).includes(placement))
      .map((view) => ({
        pluginId: plugin.id,
        pluginName: manifest.name,
        viewId: view.id,
        title: view.title,
        icon: view.icon,
      }));
  });
}

export const getPluginPages = (plugins: ReadonlyArray<PluginInfo>, projectId: ProjectId | null) =>
  getPluginViews(plugins, projectId, "page");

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
