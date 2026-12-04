import type { PluginInfo } from "@t3tools/contracts";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { pluginCodeFenceRenderer } from "./pluginCodeFenceRenderer";

const plugin = (id: string, extra: Partial<PluginInfo> = {}): PluginInfo => ({
  id,
  revision: "1",
  manifest: {
    id: id.split("@")[0]!,
    name: "Diagrams",
    description: "",
    version: "1.0.0",
    views: [
      { id: "diagram", title: "Diagram", icon: "square", entry: "v.tsx", placements: ["chat"] },
    ],
    codeFenceRenderers: [{ languages: ["mermaid"], view: "diagram" }],
  },
  ...extra,
});

it("finds the view claiming a fence language, preferring the thread's draft", () => {
  const kept = plugin("diagrams");
  const draft = plugin("diagrams@thread-1", { draftThreadId: ThreadId.make("thread-1") });
  expect(pluginCodeFenceRenderer([kept, draft], "Mermaid", "thread-1", undefined)).toEqual({
    pluginId: "diagrams@thread-1",
    viewId: "diagram",
  });
  expect(pluginCodeFenceRenderer([kept, draft], "mermaid", "thread-2", undefined)).toEqual({
    pluginId: "diagrams",
    viewId: "diagram",
  });
  expect(pluginCodeFenceRenderer([kept], "python", "thread-1", undefined)).toBeUndefined();
});

it("skips a plugin that is off, globally or in the project", () => {
  const project = ProjectId.make("project-1");
  expect(
    pluginCodeFenceRenderer([plugin("diagrams", { disabled: true })], "mermaid", "t", undefined),
  ).toBeUndefined();
  expect(
    pluginCodeFenceRenderer(
      [plugin("diagrams", { disabledIn: [project] })],
      "mermaid",
      "t",
      project,
    ),
  ).toBeUndefined();
});
