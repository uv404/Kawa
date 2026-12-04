import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { fetchPluginFile, pluginViewLoad, sharedModulesOf } from "./pluginViews";

const resource = vi.hoisted(() => vi.fn(async () => new Response("Not Found", { status: 404 })));
vi.mock("../../state/plugins", () => ({ fetchPluginResource: resource }));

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

  await pluginViewLoad(null, "hello", "greeting", "1", ProjectId.make("project-1"));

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

it("loads identical plugin ids and revisions separately on each environment", async () => {
  resource.mockClear();
  const windows = EnvironmentId.make("windows");
  const wsl = EnvironmentId.make("wsl");
  const projectId = ProjectId.make("remote-project");
  await pluginViewLoad(windows, "hello", "greeting", "same-revision", projectId);
  await pluginViewLoad(wsl, "hello", "greeting", "same-revision", projectId);
  await pluginViewLoad(wsl, "hello", "greeting", "same-revision", projectId);
  expect(resource.mock.calls).toEqual([
    [windows, "/api/plugins/hello/views/greeting.js", { projectId }],
    [wsl, "/api/plugins/hello/views/greeting.js", { projectId }],
  ]);
});

it("reads a stored file from the view's environment and refuses another plugin's file", async () => {
  resource.mockClear();
  resource.mockResolvedValueOnce(new Response("stored data"));
  const wsl = EnvironmentId.make("wsl");
  const path = "/api/plugins/hello/storage/project/file.txt";
  expect(await (await fetchPluginFile(wsl, "hello", path)).text()).toBe("stored data");
  expect(resource).toHaveBeenCalledWith(wsl, path, undefined);
  await expect(
    fetchPluginFile(wsl, "hello", "/api/plugins/other/storage/project/file.txt"),
  ).rejects.toThrow("Not a storage file URL");
});
