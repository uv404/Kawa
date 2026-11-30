import { EnvironmentId, type PluginInfo, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { pluginPaletteActions } from "./plugins";

it("only exposes ready plugin actions with an id scoped to their owning plugin", () => {
  const environmentId = EnvironmentId.make("local");
  const plugin = (id: string, status: Partial<PluginInfo> = {}): PluginInfo => ({
    id,
    revision: "revision",
    manifest: {
      id,
      name: id,
      description: "",
      version: "1.0.0",
      commandPaletteActions: [{ id: "run", title: "Run" }],
    },
    ...status,
  });
  const ready = plugin("ready");
  const other = plugin("other");
  const plugins = [
    ready,
    other,
    plugin("off", { disabled: true }),
    plugin("broken", { error: "Failed to load" }),
    // Palette actions are not tied to a thread, so a draft adds none.
    plugin("draft", { id: "draft@thread-1", draftThreadId: ThreadId.make("thread-1") }),
  ];

  expect([...pluginPaletteActions(environmentId, plugins).keys()]).toEqual([
    "plugin.ready.run",
    "plugin.other.run",
  ]);
  expect([...pluginPaletteActions(environmentId, [other]).keys()]).toEqual(["plugin.other.run"]);
});
