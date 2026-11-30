import type { PluginInfo } from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { pluginToolCallDisplay } from "./pluginToolCallDisplay";

const plugin = (id: string, extra: Partial<PluginInfo> = {}): PluginInfo => ({
  id,
  revision: "1",
  manifest: {
    id: id.split("@")[0]!,
    name: "Board",
    description: "",
    version: "1.0.0",
    agentTools: [{ name: "add_card", description: "Adds a card." }],
    views: [
      { id: "card-row", title: "Card", icon: "square", entry: "v.tsx", placements: ["chat"] },
    ],
    toolCallDisplays: [{ tool: "add_card", view: "card-row" }],
  },
  ...extra,
});

it("finds the declared view for a plugin's own tool, preferring the thread's draft", () => {
  const kept = plugin("board");
  const draft = plugin("board@thread-1", { draftThreadId: ThreadId.make("thread-1") });
  const name = "mcp__t3-code__board__add_card";
  expect(pluginToolCallDisplay([kept, draft], name, "thread-1")).toEqual({
    pluginId: "board@thread-1",
    viewId: "card-row",
  });
  expect(pluginToolCallDisplay([kept, draft], name, "thread-2")).toEqual({
    pluginId: "board",
    viewId: "card-row",
  });
  expect(pluginToolCallDisplay([kept], "mcp__t3-code__board__other", "thread-1")).toBeUndefined();
  expect(pluginToolCallDisplay([kept], "Bash", "thread-1")).toBeUndefined();
});
