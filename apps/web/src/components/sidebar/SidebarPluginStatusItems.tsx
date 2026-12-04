import { useGT } from "gt-react";

import { PluginViewPanel } from "../plugins/PluginViewPanel";
import { getPluginViews } from "../plugins/pluginPages";
import { usePluginPageCatalog } from "../plugins/pluginPageState";
import { useSidebarVisibility } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** Status items of the enabled plugins, above the sidebar footer so they stay visible across threads. */
export function SidebarPluginStatusItems({
  context,
}: {
  context: Parameters<typeof usePluginPageCatalog>[0];
}) {
  const gt = useGT();
  const catalog = usePluginPageCatalog(context);
  // A collapsed sidebar keeps its content mounted; its status items pause push and timers.
  const shown = useSidebarVisibility();
  if (!catalog?.plugins) return null;
  const items = getPluginViews(catalog.plugins, catalog.projectId, "status-item");
  if (items.length === 0) return null;
  return (
    <section aria-label={gt`Plugin status items`} className="flex flex-col gap-1 px-2 pt-1">
      {items.map((item) => (
        <Tooltip key={`${item.pluginId}/${item.viewId}`}>
          <TooltipTrigger
            render={<div className="flex h-8 min-w-0 overflow-hidden rounded-md border text-xs" />}
          >
            <PluginViewPanel
              environmentId={catalog.environmentId}
              projectId={catalog.projectId ?? undefined}
              pluginId={item.pluginId}
              viewId={item.viewId}
              shown={shown}
            />
          </TooltipTrigger>
          <TooltipPopup>{item.title}</TooltipPopup>
        </Tooltip>
      ))}
    </section>
  );
}
