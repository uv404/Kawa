import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { usePlugins } from "~/state/plugins";

import { PluginPageIcon } from "./PluginPageIcon";
import { getPluginViews } from "./pluginPages";
import { PluginViewPanel } from "./PluginViewPanel";

/** Home widgets of the enabled plugins, shown under the new-thread composer. */
export function PluginHomeWidgets(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
}) {
  const gt = useGT();
  const widgets = getPluginViews(usePlugins(props.environmentId), props.projectId, "home-widget");
  if (widgets.length === 0) return null;
  return (
    <section
      aria-label={gt("Plugin widgets")}
      className="grid max-h-[calc(50dvh-6rem)] grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2"
    >
      {widgets.map((widget) => (
        <div
          key={`${widget.pluginId}/${widget.viewId}`}
          className="flex h-44 min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-card-foreground"
        >
          <div className="flex items-center gap-2 border-b px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <PluginPageIcon name={widget.icon} className="size-3.5 shrink-0" />
            <span className="truncate">{widget.title}</span>
          </div>
          <PluginViewPanel
            environmentId={props.environmentId}
            projectId={props.projectId ?? undefined}
            pluginId={widget.pluginId}
            viewId={widget.viewId}
            shown
          />
        </div>
      ))}
    </section>
  );
}
