import { ProjectId } from "@t3tools/contracts";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { pluginViewLoad, sharedModulesOf } from "./pluginViews";

vi.mock("~/environments/primary/desktopAuth", () => ({
  readDesktopPrimaryBearerToken: async () => null,
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("asks for a project's view with projectId as a query, not in the path", async () => {
  vi.stubGlobal("window", { location: new URL("http://localhost/") });
  const fetch = vi.fn(async () => new Response("Not Found", { status: 404 }));
  vi.stubGlobal("fetch", fetch);

  await pluginViewLoad("hello", "greeting", "1", ProjectId.make("project-1"));

  expect(fetch).toHaveBeenCalledWith(
    "http://localhost/api/plugins/hello/views/greeting.js?projectId=project-1",
    { credentials: "include" },
  );
});

it("finds the shared modules a built view reads, once each", () => {
  const source = [
    'var r = globalThis.__tonicodePluginRuntime["react"];',
    'var c = globalThis.__tonicodePluginRuntime["recharts"];',
    'var s = globalThis.__tonicodePluginRuntime["@dnd-kit/sortable"];',
    'var again = globalThis.__tonicodePluginRuntime["recharts"];',
  ].join("\n");
  expect(sharedModulesOf(source)).toEqual(["react", "recharts", "@dnd-kit/sortable"]);
  expect(sharedModulesOf("export default () => null;")).toEqual([]);
});
