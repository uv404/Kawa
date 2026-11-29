import type { PluginInfo } from "@t3tools/contracts";

export function getPluginPages(plugins: ReadonlyArray<PluginInfo>) {
  return plugins.flatMap((plugin) => {
    const { manifest } = plugin;
    if (!manifest || ("disabled" in plugin && plugin.disabled === true)) return [];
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

export function pluginPageLink({ pluginId, viewId }: { pluginId: string; viewId: string }) {
  return { to: "/plugins/$pluginId/$viewId" as const, params: { pluginId, viewId } };
}
