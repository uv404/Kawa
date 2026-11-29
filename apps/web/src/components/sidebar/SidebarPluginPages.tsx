import { Link, useMatch } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { PluginPageIcon } from "../plugins/PluginPageIcon";
import { getPluginPages, pluginPageLink } from "../plugins/pluginPages";
import { usePluginPageCatalog } from "../plugins/pluginPageState";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../ui/sidebar";

export function SidebarPluginPages({
  context,
}: {
  context: Parameters<typeof usePluginPageCatalog>[0];
}) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const activePage = useMatch({
    from: "/_chat/plugins/$pluginId/$viewId",
    shouldThrow: false,
    select: (match) => match.params,
  });
  const catalog = usePluginPageCatalog(context);
  if (!catalog?.plugins) return null;
  const pages = getPluginPages(catalog.plugins, catalog.projectId);
  if (pages.length === 0) return null;

  return (
    <SidebarGroup>
      <SidebarMenu aria-label={gt("Plugin pages")}>
        {pages.map((page) => (
          <SidebarMenuItem key={`${page.pluginId}/${page.viewId}`}>
            <SidebarMenuButton
              isActive={activePage?.pluginId === page.pluginId && activePage.viewId === page.viewId}
              render={
                <Link
                  {...pluginPageLink(page, catalog.projectId)}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                  }}
                />
              }
            >
              <PluginPageIcon name={page.icon} />
              <span>{page.title}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
