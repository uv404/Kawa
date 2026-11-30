import { ProjectId, type PluginInfo, type PluginView } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { getPluginPages, getPluginViews, pluginPageLink } from "./pluginPages";

function plugin(id: string, views: ReadonlyArray<PluginView>): PluginInfo {
  return {
    id,
    revision: "1",
    manifest: { id, name: id, description: "", version: "1.0.0", views },
  };
}

it("lists declared page views and removes them when the plugin is disabled", () => {
  const page: PluginView = {
    id: "summary",
    title: "Summary",
    icon: "chart-line",
    entry: "Summary.tsx",
    placements: ["page", "side-panel"],
  };
  const chat: PluginView = { ...page, id: "inline", placements: ["chat"] };
  const dashboard = plugin("dashboard", [page, chat]);
  const second = plugin("second", [page]);
  const disabled = { ...dashboard, disabled: true };
  const projectId = ProjectId.make("first");
  const otherProjectId = ProjectId.make("second");
  const projectDisabled = { ...dashboard, disabledIn: [projectId] };

  expect(getPluginPages([dashboard, second], null)).toEqual([
    {
      pluginId: "dashboard",
      pluginName: "dashboard",
      viewId: "summary",
      title: "Summary",
      icon: "chart-line",
    },
    {
      pluginId: "second",
      pluginName: "second",
      viewId: "summary",
      title: "Summary",
      icon: "chart-line",
    },
  ]);
  expect(getPluginPages([disabled, second], otherProjectId)).toEqual(
    getPluginPages([second], otherProjectId),
  );
  expect(getPluginPages([projectDisabled, second], projectId)).toEqual(
    getPluginPages([second], projectId),
  );
  expect(getPluginPages([projectDisabled, second], otherProjectId)).toEqual(
    getPluginPages([dashboard, second], otherProjectId),
  );
  expect(pluginPageLink({ pluginId: dashboard.id, viewId: page.id }, projectId).search).toEqual({
    projectId,
  });
});

it("lists views for any placement", () => {
  const widget: PluginView = {
    id: "quota",
    title: "Quota",
    icon: "gauge",
    entry: "Quota.tsx",
    placements: ["home-widget", "status-item"],
  };
  const meter = plugin("meter", [widget]);
  expect(getPluginViews([meter], null, "home-widget").map((view) => view.viewId)).toEqual([
    "quota",
  ]);
  expect(getPluginViews([meter], null, "page")).toEqual([]);
  expect(getPluginViews([{ ...meter, disabled: true }], null, "status-item")).toEqual([]);
});

it("shows a moved view only in the placements the user chose", () => {
  const view: PluginView = {
    id: "quota",
    title: "Quota",
    icon: "gauge",
    entry: "Quota.tsx",
    placements: ["page", "home-widget"],
  };
  const moved = { ...plugin("meter", [view]), viewPlacements: { quota: ["home-widget" as const] } };
  expect(getPluginViews([moved], null, "page")).toEqual([]);
  expect(getPluginViews([moved], null, "home-widget").map((entry) => entry.viewId)).toEqual([
    "quota",
  ]);
});
