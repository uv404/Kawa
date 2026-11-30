import {
  isPluginEnabledForProject,
  pluginViewPlacements,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { usePluginSnapshot } from "../state/plugins";

/**
 * The thread's right panel surfaces without plugin tabs that are off here or moved out of the side
 * panel. Every hook runs before the filter so the compiler caches it: a new array on each render
 * makes usePanelPresence set state during render and loop.
 */
export function useVisibleRightPanelSurfaces(
  threadRef: ScopedThreadRef | null,
  projectId: ProjectId | null | undefined,
  enabled: boolean,
) {
  const state = useRightPanelStore((store) =>
    selectThreadRightPanelState(store.byThreadKey, threadRef),
  );
  const hasPluginTabs = useRightPanelStore((store) =>
    selectThreadRightPanelState(store.byThreadKey, threadRef).surfaces.some(
      (surface) => surface.kind === "plugin",
    ),
  );
  const plugins = usePluginSnapshot(
    enabled && state.isOpen && hasPluginTabs ? (threadRef?.environmentId ?? null) : null,
  );
  if (!hasPluginTabs) return state.surfaces;
  return state.surfaces.filter((surface) => {
    if (surface.kind !== "plugin") return true;
    if (plugins === null) return false;
    const plugin = plugins.find((entry) => entry.id === surface.pluginId);
    if (!plugin) return true;
    const view = plugin.manifest?.views?.find((entry) => entry.id === surface.viewId);
    // A view the user moved out of the side panel closes its open tabs too.
    return (
      isPluginEnabledForProject(plugin, projectId) &&
      (!view || pluginViewPlacements(plugin, view).includes("side-panel"))
    );
  });
}
