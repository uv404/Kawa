import { useAtomValue } from "@effect/atom-react";
import { createFileRoute } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { PluginViewPanel } from "~/components/plugins/PluginViewPanel";
import { primaryPluginPagesAtom } from "~/components/plugins/pluginPageState";
import { Empty, EmptyHeader, EmptyTitle } from "~/components/ui/empty";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";

export const Route = createFileRoute("/_chat/plugins/$pluginId/$viewId")({
  component: PluginPage,
});

function PluginPage() {
  const gt = useGT();
  const { pluginId, viewId } = Route.useParams();
  const catalog = useAtomValue(primaryPluginPagesAtom);
  const page = catalog?.pages?.find((item) => item.pluginId === pluginId && item.viewId === viewId);
  const loading = catalog !== null && catalog.pages === null;
  const title = page?.title ?? gt("Plugin pages");

  return (
    <SidebarInset
      {...workspaceAreaProps("plugin-page", 1, title)}
      role="main"
      className="h-dvh min-h-0 min-w-0 overflow-hidden"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="truncate text-sm font-medium">{title}</h1>
      </WorkspacePageHeader>
      {page && catalog ? (
        <PluginViewPanel
          key={`${catalog.environmentId}/${pluginId}/${viewId}`}
          environmentId={catalog.environmentId}
          pluginId={pluginId}
          viewId={viewId}
        />
      ) : loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="lg" tone="muted" />
        </div>
      ) : (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>{gt("Plugin page unavailable")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </SidebarInset>
  );
}
