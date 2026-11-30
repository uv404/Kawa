import { pluginViewPlacements, ProjectId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { PluginViewPanel } from "~/components/plugins/PluginViewPanel";
import { usePluginPageCatalog } from "~/components/plugins/pluginPageState";
import { Empty, EmptyHeader, EmptyTitle } from "~/components/ui/empty";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { workspaceAreaProps } from "~/lib/workspaceFocus";

const isProjectId = Schema.is(ProjectId);

export const Route = createFileRoute("/_chat/plugins/$pluginId/$viewId")({
  validateSearch: (raw: Record<string, unknown>) =>
    isProjectId(raw.projectId) ? { projectId: raw.projectId } : {},
  component: PluginPage,
});

function PluginPage() {
  const gt = useGT();
  const { pluginId, viewId } = Route.useParams();
  const catalog = usePluginPageCatalog(useHandleNewThread());
  const plugin = catalog?.plugins?.find((item) => item.id === pluginId);
  const page = plugin?.manifest?.views?.find(
    (view) => view.id === viewId && pluginViewPlacements(plugin, view).includes("page"),
  );
  const loading = catalog !== null && catalog.plugins === null;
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
          key={`${catalog.environmentId}/${catalog.projectId ?? ""}/${pluginId}/${viewId}`}
          environmentId={catalog.environmentId}
          projectId={catalog.projectId ?? undefined}
          pluginId={pluginId}
          viewId={viewId}
          shown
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
