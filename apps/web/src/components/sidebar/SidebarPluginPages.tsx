import { useAtomValue } from "@effect/atom-react";
import { Link, useMatch } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { PluginPageIcon } from "../plugins/PluginPageIcon";
import { pluginPageLink } from "../plugins/pluginPages";
import { primaryPluginPagesAtom } from "../plugins/pluginPageState";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../ui/sidebar";

export function SidebarPluginPages() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const activePage = useMatch({
    from: "/_chat/plugins/$pluginId/$viewId",
    shouldThrow: false,
    select: (match) => match.params,
  });
  const pages = useAtomValue(primaryPluginPagesAtom)?.pages;
  if (!pages?.length) return null;

  return (
    <SidebarGroup>
      <SidebarMenu aria-label={gt("Plugin pages")}>
        {pages.map((page) => (
          <SidebarMenuItem key={`${page.pluginId}/${page.viewId}`}>
            <SidebarMenuButton
              isActive={activePage?.pluginId === page.pluginId && activePage.viewId === page.viewId}
              render={
                <Link
                  {...pluginPageLink(page)}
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
