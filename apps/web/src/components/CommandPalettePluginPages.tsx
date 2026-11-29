import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";
import { PluginPageIcon } from "./plugins/PluginPageIcon";
import { getPluginPages, pluginPageLink } from "./plugins/pluginPages";
import { usePluginPageCatalog } from "./plugins/pluginPageState";

export function useCommandPalettePluginPages(
  context: Parameters<typeof usePluginPageCatalog>[0],
): ReadonlyArray<CommandPaletteActionItem> {
  const navigate = useNavigate();
  const gt = useGT();
  const catalog = usePluginPageCatalog(context);
  return catalog?.plugins
    ? getPluginPages(catalog.plugins, catalog.projectId).map((page): CommandPaletteActionItem => ({
        kind: "action",
        value: `action:plugin-page:${page.pluginId}/${page.viewId}`,
        title: page.title,
        description: page.pluginName,
        searchTerms: [page.title, page.pluginName, gt("Plugin pages")],
        icon: <PluginPageIcon name={page.icon} className={ITEM_ICON_CLASS} />,
        run: async () => {
          await navigate(pluginPageLink(page, catalog.projectId));
        },
      }))
    : [];
}
