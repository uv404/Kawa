// @effect-diagnostics nodeBuiltinImport:off - reads /proc to see that a killed process is gone.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  isPluginEnabledForProject,
  pluginViewPlacements,
  ProjectId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Deferred from "effect/Deferred";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Connectors from "./Connectors.ts";
import * as PluginHost from "./PluginHost.ts";
import * as PluginStorage from "./PluginStorage.ts";

// Echoes what the API received, so a test can see the credential reached it and not the plugin.
const echoHttpClient = HttpClient.make((request) =>
  Effect.succeed(
    HttpClientResponse.fromWeb(
      request,
      new Response(JSON.stringify({ url: request.url, sawAuth: request.headers.authorization })),
    ),
  ),
);

const makeLayer = (
  settings: Parameters<typeof ServerSettings.layerTest>[0] = {},
  baseDir: string | { readonly prefix: string } = { prefix: "t3-plugins-test-" },
) =>
  Layer.effect(
    PluginHost.PluginHost,
    // Real worker threads: a hung call has to be stopped by the wall clock.
    PluginHost.make({
      callTimeout: Duration.millis(500),
      agentToolTimeLimit: Duration.millis(1500),
    }),
  ).pipe(
    Layer.provideMerge(
      Connectors.layer.pipe(
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(Layer.succeed(HttpClient.HttpClient, echoHttpClient)),
      ),
    ),
    Layer.provideMerge(PluginStorage.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
    Layer.provideMerge(ServerSettings.layerTest(settings)),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
const layerHost = (baseDir: string | { readonly prefix: string }) => makeLayer({}, baseDir);
const layerTest = makeLayer();

const installFixture = Effect.fn("installFixture")(function* (folder = "hello") {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { pluginsDir } = yield* ServerConfig.ServerConfig;
  yield* fs.makeDirectory(pluginsDir, { recursive: true });
  yield* fs.copy(
    path.join(import.meta.dirname, "../../test/fixtures/plugins/hello"),
    path.join(pluginsDir, folder),
  );
});

// Server code for a copy of the hello fixture that writes and reads every storage scope.
const STORAGE_SERVER = `
export default (api) => ({
  write: async ({ projectId, threadId, text }) => {
    await api.storage.plugin.set("who", "plugin " + text);
    await api.storage.project(projectId).set("who", "project " + text);
    await api.storage.thread(threadId).set("who", "thread " + text);
    await api.storage.thread(threadId).writeFile("note.txt", "file " + text);
    return api.storage.thread(threadId).fileUrl("note.txt");
  },
  read: async ({ projectId, threadId }) => {
    const file = await api.storage.thread(threadId).readFile("note.txt");
    return {
      plugin: await api.storage.plugin.get("who"),
      project: await api.storage.project(projectId).get("who"),
      thread: await api.storage.thread(threadId).get("who"),
      file: file && new TextDecoder().decode(file),
    };
  },
  escape: () => api.storage.plugin.writeFile("../../escape.txt", "x"),
});
`;

const installStoragePlugin = Effect.fn("installStoragePlugin")(function* (id: string) {
  yield* installFixture(id);
  yield* writePlugin(id, {
    "plugin.json": manifest(id, { server: "server/index.ts" }),
    "server/index.ts": STORAGE_SERVER,
  });
});

const writePlugin = Effect.fn("writePlugin")(function* (
  folder: string,
  files: Readonly<Record<string, string>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { pluginsDir } = yield* ServerConfig.ServerConfig;
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(pluginsDir, folder, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, contents);
  }
});

const manifest = (id: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id, name: id, description: "", version: "1.0.0", ...extra });

describe("PluginHost", () => {
  it.live(
    "reports an invalid plugin.json or a folder that is not its id as text naming the field",
    () =>
      Effect.gen(function* () {
        yield* installFixture();
        yield* writePlugin("bad-version", {
          "plugin.json": JSON.stringify({
            id: "bad-version",
            name: "x",
            description: "",
            version: "1",
          }),
        });
        yield* writePlugin("folder-name", { "plugin.json": manifest("other-id") });
        yield* writePlugin("no-manifest", { "README.md": "" });
        yield* writePlugin(".drafts/thread-1/draft", { "plugin.json": manifest("draft") });

        const plugins = yield* (yield* PluginHost.PluginHost).list();

        expect(plugins.map((plugin) => plugin.id)).toEqual([
          "bad-version",
          "draft@thread-1",
          "folder-name",
          "hello",
          "no-manifest",
        ]);
        expect(plugins.find((plugin) => plugin.id === "draft@thread-1")?.draftThreadId).toBe(
          "thread-1",
        );
        const errorOf = (id: string) => plugins.find((plugin) => plugin.id === id)?.error;
        expect(errorOf("bad-version")).toContain('at ["version"]');
        expect(errorOf("folder-name")).toContain(
          'id: "other-id" must equal the folder name "folder-name"',
        );
        expect(errorOf("no-manifest")).toContain("plugin.json is missing");
        expect(plugins.find((plugin) => plugin.id === "hello")).toMatchObject({
          manifest: {
            id: "hello",
            views: [{ id: "greeting", placements: ["side-panel", "chat"] }],
          },
        });
        expect(errorOf("hello")).toBeUndefined();
      }).pipe(Effect.provide(layerTest)),
  );

  it.live("builds the fixture's view against the host's React and calls its worker", () =>
    Effect.gen(function* () {
      yield* installFixture();
      const host = yield* PluginHost.PluginHost;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir, pluginCacheDir } = yield* ServerConfig.ServerConfig;

      const view = yield* host.buildView("hello", "greeting");
      expect(view).toContain('globalThis.__tonicodePluginRuntime["react"]');
      expect(view).toContain('globalThis.__tonicodePluginRuntime["react/jsx-runtime"]');
      expect(view).not.toContain("react.production");
      expect(yield* fs.exists(path.join(pluginCacheDir, "hello", "view-greeting.js"))).toBe(true);

      yield* fs.copy(
        path.join(import.meta.dirname, "../../test/fixtures/plugins/live-demo"),
        path.join(pluginsDir, "live-demo"),
      );
      const live = yield* host.buildView("live-demo", "live");
      expect(live).toContain('globalThis.__tonicodePluginRuntime["tonicode"]');

      yield* fs.copy(
        path.join(import.meta.dirname, "../../test/fixtures/plugins/kitchen-sink"),
        path.join(pluginsDir, "kitchen-sink"),
      );
      const board = yield* host.buildView("kitchen-sink", "board");
      for (const shared of [
        "tonicode/ui",
        "recharts",
        "@dnd-kit/core",
        "@dnd-kit/sortable",
        "@dnd-kit/utilities",
        "@dnd-kit/modifiers",
        "lucide-react",
      ]) {
        expect(board).toContain(`globalThis.__tonicodePluginRuntime[${JSON.stringify(shared)}]`);
      }
      // Shared, not bundled: the view carries none of the libraries' own code.
      expect(board).not.toContain("recharts-surface");
      expect(yield* host.buildView("kitchen-sink", "overlays")).toContain(
        'globalThis.__tonicodePluginRuntime["react-dom"]',
      );

      yield* writePlugin("imports", {
        "plugin.json": manifest("imports", {
          views: [
            { id: "main", title: "Imports", icon: "box", entry: "View.tsx", placements: ["page"] },
          ],
        }),
        "View.tsx":
          'import { useRouter } from "@tanstack/react-router"; export default function View() { return useRouter(); }',
      });
      expect((yield* host.check("imports")).findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: expect.stringContaining(
              'Plugin view import "@tanstack/react-router" is not shared. Use tonicode/ui',
            ),
          }),
        ]),
      );
      yield* writePlugin("imports", {
        "View.tsx":
          'import { value } from "private-helper"; export default function View() { return value; }',
        "node_modules/private-helper/package.json": '{"name":"private-helper","main":"index.js"}',
        "node_modules/private-helper/index.js": 'export const value = "private plugin dependency";',
      });
      expect(yield* host.buildView("imports", "main")).toContain("private plugin dependency");

      const result = yield* host.call({
        pluginId: "hello",
        method: "greet",
        input: { name: "Ada" },
      });
      expect(result).toEqual({ message: "Hello, Ada, from hello's server code." });

      const missing = yield* host
        .call({ pluginId: "hello", method: "nope" })
        .pipe(Effect.asVoid, Effect.flip);
      expect(missing).toMatchObject({ reason: "server-failed" });
      expect(missing.message).toContain('no method "nope"');
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("server code calls a connector it declares, with Tonicode adding the credential", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { connectorsDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(path.join(connectorsDir, "wiki"), { recursive: true });
      yield* fs.writeFileString(
        path.join(connectorsDir, "wiki", "connector.json"),
        JSON.stringify({
          id: "wiki",
          name: "Wiki",
          type: "api",
          baseUrl: "https://wiki.corp/api",
          auth: { type: "token", header: "Authorization", prefix: "Bearer " },
        }),
      );
      const server = `export default (api) => ({
        page: async () => {
          const response = await api.connectors.fetch("wiki", "pages/1");
          return { ok: response.ok, body: response.json(), keys: Object.keys(api.connectors) };
        },
      });`;
      yield* writePlugin("reader", {
        "plugin.json": manifest("reader", { server: "server.ts", connectors: ["wiki"] }),
        "server.ts": server,
      });
      yield* writePlugin("sneaky", {
        "plugin.json": manifest("sneaky", { server: "server.ts" }),
        "server.ts": server,
      });
      const host = yield* PluginHost.PluginHost;

      const unconnected = yield* host
        .call({ pluginId: "reader", method: "page" })
        .pipe(Effect.asVoid, Effect.flip);
      expect(unconnected.message).toContain("wiki: not connected");
      const statusOf = (plugins: ReadonlyArray<{ id: string; connectors?: unknown }>) =>
        plugins.find((plugin) => plugin.id === "reader")?.connectors;
      expect(statusOf(yield* host.list())).toMatchObject([{ id: "wiki", connected: false }]);

      yield* (yield* Connectors.Connectors).connect({
        connectorId: "wiki",
        credential: { type: "token", token: "tok-123" },
      });
      expect(yield* host.call({ pluginId: "reader", method: "page" })).toEqual({
        ok: true,
        body: { url: "https://wiki.corp/api/pages/1", sawAuth: "Bearer tok-123" },
        keys: ["fetch"],
      });
      // The plugin list carries the status, so views leave their Connect state.
      expect(statusOf(yield* host.list())).toMatchObject([{ id: "wiki", connected: true }]);

      const undeclared = yield* host
        .call({ pluginId: "sneaky", method: "page" })
        .pipe(Effect.asVoid, Effect.flip);
      expect(undeclared.message).toContain('add it to "connectors"');
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("validates palette handlers at load and rejects actions from older revisions", () =>
    Effect.gen(function* () {
      const host = yield* PluginHost.PluginHost;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      const declaration = { id: "announce", title: "Announce" };

      yield* writePlugin("actions", {
        "plugin.json": manifest("actions", {
          server: "server.ts",
          commandPaletteActions: [declaration],
        }),
        "server.ts": "export default () => ({});",
      });
      const [broken] = yield* host.list();
      expect(broken?.error).toContain(
        '"announce" is declared in plugin.json but the server entry has no such method',
      );
      expect(broken?.manifest?.commandPaletteActions).toEqual([declaration]);

      yield* writePlugin("actions", {
        "server.ts": 'export default () => ({ announce: () => "announced" });',
      });
      const [loaded] = yield* host.list();
      expect(loaded?.error).toBeUndefined();
      const action = {
        pluginId: "actions",
        method: "announce",
        actionRevision: loaded!.revision,
      };
      expect(yield* host.call(action)).toBe("announced");

      yield* writePlugin("actions", {
        "plugin.json": manifest("actions", { server: "server.ts" }),
      });
      expect(yield* host.call(action).pipe(Effect.asVoid, Effect.flip)).toMatchObject({
        reason: "not-found",
      });

      yield* fs.remove(path.join(pluginsDir, "actions"), { recursive: true });
      expect(yield* host.list()).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("names a missing view file relative to the plugin folder", () =>
    Effect.gen(function* () {
      yield* installFixture();
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      yield* fs.remove(path.join(pluginsDir, "hello", "views", "Greeting.tsx"));

      const error = yield* PluginHost.PluginHost.pipe(
        Effect.flatMap((host) => host.buildView("hello", "greeting")),
        Effect.asVoid,
        Effect.flip,
      );
      expect(error).toMatchObject({ reason: "build-failed" });
      expect(error.message).toMatch(/views[\\/]+Greeting\.tsx/);
      expect(error.message).not.toContain(pluginsDir);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("stops server code that hangs or fails to start and keeps serving other plugins", () =>
    Effect.gen(function* () {
      yield* installFixture();
      yield* writePlugin("stuck", {
        "plugin.json": manifest("stuck", { server: "server.ts" }),
        "server.ts": "export default () => ({ spin: () => { while (true) {} } });",
      });
      yield* writePlugin("broken", {
        "plugin.json": manifest("broken", { server: "server.ts" }),
        "server.ts": 'export default () => { throw new Error("cannot start"); };',
      });
      const host = yield* PluginHost.PluginHost;

      const hung = yield* host
        .call({ pluginId: "stuck", method: "spin" })
        .pipe(Effect.asVoid, Effect.flip);
      expect(hung.reason).toBe("timeout");
      const broken = yield* host
        .call({ pluginId: "broken", method: "any" })
        .pipe(Effect.asVoid, Effect.flip);
      expect(broken.message).toContain("cannot start");

      expect(yield* host.call({ pluginId: "hello", method: "greet" })).toEqual({
        message: "Hello, world, from hello's server code.",
      });
      const plugins = yield* host.list();
      const errorOf = (id: string) => plugins.find((plugin) => plugin.id === id)?.error;
      expect(errorOf("stuck")).toContain("did not answer in time");
      expect(errorOf("broken")).toContain("cannot start");
      expect(errorOf("hello")).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it("maps watch events to the plugin they touch", () => {
    expect(PluginHost.pluginIdOfWatchPath(null)).toBeNull();
    expect(PluginHost.pluginIdOfWatchPath("hello")).toBe("hello");
    expect(PluginHost.pluginIdOfWatchPath("hello/views/Greeting.tsx")).toBe("hello");
    expect(PluginHost.pluginIdOfWatchPath("hello\\views\\Greeting.tsx")).toBe("hello");
    expect(PluginHost.pluginIdOfWatchPath("hello/node_modules/react/index.js")).toBeUndefined();
    expect(PluginHost.pluginIdOfWatchPath(".drafts/thread-1/draft/plugin.json")).toBe(
      "draft@thread-1",
    );
    expect(PluginHost.pluginIdOfWatchPath(".drafts/thread-1")).toBeNull();
    expect(PluginHost.pluginIdOfWatchPath(".drafts/a:b/draft/plugin.json")).toBeUndefined();
    expect(PluginHost.pluginIdOfWatchPath(".drafts/t/draft/node_modules/x.js")).toBeUndefined();
    expect(PluginHost.pluginIdOfWatchPath(".git/HEAD")).toBeUndefined();
  });

  it.live("reloads an edited plugin: a build error shows as failed and fixing it recovers", () =>
    Effect.gen(function* () {
      const host = yield* PluginHost.PluginHost;
      const viewFile = (body: string) => `export default function View() { ${body} }`;
      yield* writePlugin("live", {
        "plugin.json": manifest("live", {
          server: "server.ts",
          views: [
            {
              id: "main",
              title: "Main",
              icon: "puzzle",
              entry: "View.tsx",
              placements: ["side-panel"],
            },
          ],
        }),
        "server.ts": 'export default () => ({ version: () => "first" });',
        "View.tsx": viewFile("return null;"),
      });
      const [first] = yield* host.list();
      expect(first).toMatchObject({ id: "live", manifest: { id: "live" } });
      expect(first?.error).toBeUndefined();
      expect(yield* host.call({ pluginId: "live", method: "version" })).toBe("first");

      yield* writePlugin("live", { "View.tsx": viewFile("return <div>;") });
      const [broken] = yield* host.list();
      expect(broken?.revision).not.toBe(first?.revision);
      expect(broken?.error).toContain("Plugin build failed");
      expect(broken?.error).toContain("View.tsx");
      expect(broken?.manifest?.id).toBe("live");

      yield* writePlugin("live", {
        "View.tsx": viewFile("return <div />;"),
        "server.ts": 'export default () => ({ version: () => "second!" });',
      });
      const [fixed] = yield* host.list();
      expect(fixed?.error).toBeUndefined();
      // The old worker was ended, so the edited server code answers.
      expect(yield* host.call({ pluginId: "live", method: "version" })).toBe("second!");
      // Nothing changed, so nothing reloads.
      expect((yield* host.list())[0]?.revision).toBe(fixed?.revision);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("pushes a changed list when the watcher sees a saved file", () =>
    Effect.gen(function* () {
      yield* installFixture();
      const host = yield* PluginHost.PluginHost;
      const updates = yield* host.changes.pipe(Stream.toQueue({ capacity: "unbounded" }));
      const initial = yield* Queue.take(updates);
      expect(initial.map((plugin) => plugin.id)).toEqual(["hello"]);

      yield* writePlugin("hello", {
        "plugin.json": JSON.stringify({
          id: "hello",
          name: "Edited",
          description: "",
          version: "1.0.1",
        }),
      });
      let next = yield* Queue.take(updates);
      while (next[0]?.manifest?.name !== "Edited") next = yield* Queue.take(updates);
      expect(next[0]?.revision).not.toBe(initial[0]?.revision);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.live("pushes a channel's last value, then batched updates, to each viewer", () =>
    Effect.gen(function* () {
      yield* writePlugin("pusher", {
        "plugin.json": manifest("pusher", { server: "server.ts" }),
        "server.ts": `export default (api) => {
          let count = 0;
          api.publish("count", count);
          return { burst: (n) => { for (let i = 0; i < n; i++) api.publish("count", ++count); return count; } };
        };`,
      });
      const host = yield* PluginHost.PluginHost;
      // Subscribing starts the server code, which publishes its first value.
      const first = yield* host
        .channel({ pluginId: "pusher", channel: "count" })
        .pipe(Stream.toQueue({ capacity: "unbounded" }));
      expect(yield* Queue.take(first)).toBe(0);

      expect(yield* host.call({ pluginId: "pusher", method: "burst", input: 100 })).toBe(100);
      const seen: Array<unknown> = [];
      while (seen.at(-1) !== 100) seen.push(yield* Queue.take(first));
      expect(seen.length).toBeLessThan(10);

      const later = yield* host
        .channel({ pluginId: "pusher", channel: "count" })
        .pipe(Stream.toQueue({ capacity: "unbounded" }));
      expect(yield* Queue.take(later)).toBe(100);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.live("restarts edited server code for a channel that is still viewed", () =>
    Effect.gen(function* () {
      const server = (value: string) =>
        `export default (api) => { api.publish("version", ${JSON.stringify(value)}); return {}; };`;
      yield* writePlugin("reloader", {
        "plugin.json": manifest("reloader", { server: "server.ts" }),
        "server.ts": server("first"),
      });
      const host = yield* PluginHost.PluginHost;
      yield* host.list();
      const updates = yield* host
        .channel({ pluginId: "reloader", channel: "version" })
        .pipe(Stream.toQueue({ capacity: "unbounded" }));
      expect(yield* Queue.take(updates)).toBe("first");

      yield* writePlugin("reloader", { "server.ts": server("second") });
      yield* host.list();
      expect(yield* Queue.take(updates)).toBe("second");
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.live("measures each plugin folder with node_modules but without following links", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const platform = yield* HostProcess.Platform;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      const pluginJson = manifest("sized");
      yield* writePlugin("sized", {
        "plugin.json": pluginJson,
        "node_modules/dep/index.js": "x".repeat(1_000),
      });
      yield* writePlugin("other", { "plugin.json": manifest("other") });
      // A pnpm-style link to another folder must not be counted twice.
      yield* Effect.sync(() =>
        NodeFS.symlinkSync(
          path.join(pluginsDir, "other"),
          path.join(pluginsDir, "sized", "node_modules", "other"),
          platform === "win32" ? "junction" : "dir",
        ),
      );
      yield* (yield* PluginHost.PluginHost).list();

      const use = yield* (yield* PluginHost.PluginHost).diskUse();
      expect(use["sized"]).toBe(pluginJson.length + 1_000);
      expect(use["other"]).toBe(manifest("other").length);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("turning a plugin off stops its views and server code until it is turned back on", () =>
    Effect.gen(function* () {
      yield* installFixture();
      const host = yield* PluginHost.PluginHost;
      const settings = yield* ServerSettings.ServerSettingsService;
      const hello = () =>
        host.list().pipe(Effect.map((plugins) => plugins.find((plugin) => plugin.id === "hello")));
      yield* host.call({ pluginId: "hello", method: "greet" });

      yield* host.setEnabled({ pluginId: "hello", enabled: false });
      expect(yield* hello()).toMatchObject({ disabled: true, manifest: { name: "Hello" } });
      expect((yield* settings.getSettings).plugins.installed["hello"]).toEqual({
        fromMarketplace: false,
        enabled: false,
      });
      const view = yield* host.buildView("hello", "greeting").pipe(Effect.flip);
      expect(view.reason).toBe("disabled");
      const call = yield* host
        .call({ pluginId: "hello", method: "greet" })
        .pipe(Effect.asVoid, Effect.flip);
      expect(call.reason).toBe("disabled");

      yield* host.setEnabled({ pluginId: "hello", enabled: true });
      expect((yield* hello())?.disabled).toBeUndefined();
      expect(yield* host.call({ pluginId: "hello", method: "greet" })).toEqual({
        message: "Hello, world, from hello's server code.",
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("safe mode runs no plugin code and keeps each saved on/off choice", () =>
    Effect.gen(function* () {
      yield* installFixture();
      const host = yield* PluginHost.PluginHost;
      const hello = () =>
        host.list().pipe(Effect.map((plugins) => plugins.find((plugin) => plugin.id === "hello")));
      yield* host.call({ pluginId: "hello", method: "greet" });

      yield* host.setSafeMode(true);
      const plugin = yield* hello();
      expect(plugin).toMatchObject({ safeMode: true, manifest: { name: "Hello" } });
      expect(plugin?.disabled).toBeUndefined();
      expect(isPluginEnabledForProject(plugin!)).toBe(false);
      const call = yield* host
        .call({ pluginId: "hello", method: "greet" })
        .pipe(Effect.asVoid, Effect.flip);
      expect(call.reason).toBe("disabled");
      expect((yield* host.buildView("hello", "greeting").pipe(Effect.flip)).reason).toBe(
        "disabled",
      );
      // The Plugins tab still works: turning the broken plugin off is saved for later.
      yield* host.setEnabled({ pluginId: "hello", enabled: false });
      expect(yield* hello()).toMatchObject({ safeMode: true, disabled: true });
      yield* host.setEnabled({ pluginId: "hello", enabled: true });

      yield* host.setSafeMode(false);
      expect((yield* hello())?.safeMode).toBeUndefined();
      expect(yield* host.call({ pluginId: "hello", method: "greet" })).toEqual({
        message: "Hello, world, from hello's server code.",
      });
    }).pipe(Effect.provide(layerTest)),
  );

  const claudeHome = NodeFS.mkdtempSync(`${NodeOS.tmpdir()}/t3-plugin-claude-home-`);
  it.live(
    "installs a missing skill into the server's Claude home only when asked, and keeps it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { connectorsDir } = yield* ServerConfig.ServerConfig;
        const host = yield* PluginHost.PluginHost;
        yield* writePlugin("notes", {
          "plugin.json": manifest("notes", {
            connectors: ["wiki"],
            skills: ["notes-search", "connector-wiki", "notes-unshipped"],
          }),
          "skills/notes-search/SKILL.md": "---\nname: notes-search\n---\n",
          "skills/notes-search/reference.md": "more",
        });
        yield* fs.makeDirectory(path.join(connectorsDir, "wiki"), { recursive: true });
        yield* fs.writeFileString(path.join(connectorsDir, "wiki", "SKILL.md"), "wiki skill");
        yield* fs.writeFileString(path.join(connectorsDir, "wiki", "connector.json"), "{}");

        const notes = () =>
          host
            .list()
            .pipe(Effect.map((plugins) => plugins.find((plugin) => plugin.id === "notes")));
        expect((yield* notes())?.missingSkills).toEqual([
          { name: "notes-search", shipped: true },
          { name: "connector-wiki", shipped: true },
          { name: "notes-unshipped", shipped: false },
        ]);

        yield* host.installSkill({ pluginId: "notes", skill: "notes-search" });
        yield* host.installSkill({ pluginId: "notes", skill: "connector-wiki" });
        const skills = path.join(claudeHome, "skills");
        expect(yield* fs.readFileString(path.join(skills, "notes-search", "reference.md"))).toBe(
          "more",
        );
        expect(yield* fs.readDirectory(path.join(skills, "connector-wiki"))).toEqual(["SKILL.md"]);
        expect((yield* notes())?.missingSkills).toEqual([
          { name: "notes-unshipped", shipped: false },
        ]);
        const unlisted = yield* host
          .installSkill({ pluginId: "notes", skill: "other" })
          .pipe(Effect.flip);
        expect(unlisted.reason).toBe("not-found");

        yield* host.remove("notes");
        expect(yield* fs.exists(path.join(skills, "notes-search", "SKILL.md"))).toBe(true);
      }).pipe(
        Effect.provide(
          makeLayer({
            providerInstances: {
              [ProviderInstanceId.make("claudeAgent")]: {
                driver: "claudeAgent",
                config: { homePath: claudeHome },
              },
            },
          } as Parameters<typeof ServerSettings.layerTest>[0]),
        ),
      ),
  );

  it.live("the tool display fixture checks clean and builds its display views", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      const host = yield* PluginHost.PluginHost;
      yield* fs.makeDirectory(pluginsDir, { recursive: true });
      yield* fs.copy(
        path.join(import.meta.dirname, "../../test/fixtures/plugins/tool-display"),
        path.join(pluginsDir, "tool-display"),
      );
      expect((yield* host.check("tool-display")).findings).toEqual([]);
      expect(yield* host.buildView("tool-display", "card-row")).toContain("Card added");
      expect(
        yield* host.callAgentTool({
          pluginId: "tool-display",
          tool: "add_card",
          input: { title: "Ship it" },
        }),
      ).toEqual({ id: 1, title: "Ship it" });
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("the ask-user fixture checks clean and builds its form view", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      const host = yield* PluginHost.PluginHost;
      yield* fs.makeDirectory(pluginsDir, { recursive: true });
      yield* fs.copy(
        path.join(import.meta.dirname, "../../test/fixtures/plugins/ask-user"),
        path.join(pluginsDir, "ask-user"),
      );
      expect((yield* host.check("ask-user")).findings).toEqual([]);
      expect(yield* host.buildView("ask-user", "choice-form")).toContain("choice-form");
    }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "the workflow-demo fixture checks clean, and its server code starts and signals its workflow",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { pluginsDir } = yield* ServerConfig.ServerConfig;
        const host = yield* PluginHost.PluginHost;
        yield* fs.makeDirectory(pluginsDir, { recursive: true });
        yield* fs.copy(
          path.join(import.meta.dirname, "../../test/fixtures/plugins/workflow-demo"),
          path.join(pluginsDir, "workflow-demo"),
        );
        expect((yield* host.check("workflow-demo")).findings).toEqual([]);

        const seen: Array<readonly [string, unknown, string]> = [];
        yield* host.provideApi("workflows", (op, args, _manifest, pluginId) =>
          Effect.sync(() => {
            seen.push([op, args, pluginId]);
            return op === "start" ? { runId: "run-1" } : "delivered";
          }),
        );
        expect(
          yield* host.callAgentTool({
            pluginId: "workflow-demo",
            tool: "start_review",
            input: { topic: "docs" },
            threadId: "thread-1",
          }),
        ).toEqual({ runId: "run-1" });
        expect(
          yield* host.callAgentTool({
            pluginId: "workflow-demo",
            tool: "approve_review",
            input: { runId: "run-1" },
          }),
        ).toBe("delivered");
        expect(seen).toEqual([
          [
            "start",
            {
              name: "review",
              input: { topic: "docs" },
              idempotencyKey: "review-docs",
              threadId: "thread-1",
            },
            "workflow-demo",
          ],
          ["signal", { runId: "run-1", wait: "approve", value: "approved" }, "workflow-demo"],
        ]);
      }).pipe(Effect.provide(layerTest)),
  );

  it.live("saves declared settings after checking them, and server code reads them", () =>
    Effect.gen(function* () {
      const host = yield* PluginHost.PluginHost;
      yield* writePlugin("prefs", {
        "plugin.json": manifest("prefs", {
          server: "server/index.ts",
          agentTools: [{ name: "read_settings", description: "Reads settings." }],
          settings: [
            { key: "team", title: "Team", type: "text", default: "core" },
            { key: "limit", title: "Limit", type: "number" },
            { key: "compact", title: "Compact", type: "boolean", default: false },
            { key: "sort", title: "Sort", type: "select", options: ["new", "old"], default: "new" },
          ],
        }),
        "server/index.ts": "export default (api) => ({ read_settings: () => api.settings() });",
      });
      expect(yield* host.settings("prefs")).toEqual({
        team: "core",
        limit: null,
        compact: false,
        sort: "new",
      });

      yield* host.setSetting({ pluginId: "prefs", key: "team", value: "web" });
      yield* host.setSetting({ pluginId: "prefs", key: "sort", value: "old" });
      for (const [key, value] of [
        ["sort", "random"],
        ["limit", "10"],
        ["compact", 1],
        ["nope", true],
      ] as const) {
        const error = yield* host.setSetting({ pluginId: "prefs", key, value }).pipe(Effect.flip);
        expect(error.reason).toBe(key === "nope" ? "not-found" : "invalid-input");
      }
      const saved = { team: "web", limit: null, compact: false, sort: "old" };
      expect(yield* host.settings("prefs")).toEqual(saved);
      expect(
        yield* host.callAgentTool({ pluginId: "prefs", tool: "read_settings", input: {} }),
      ).toEqual(saved);
      expect((yield* host.check("prefs")).findings).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("the code fence fixture checks clean and builds its renderer view", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      const host = yield* PluginHost.PluginHost;
      yield* fs.makeDirectory(pluginsDir, { recursive: true });
      yield* fs.copy(
        path.join(import.meta.dirname, "../../test/fixtures/plugins/code-fence"),
        path.join(pluginsDir, "code-fence"),
      );
      expect((yield* host.check("code-fence")).findings).toEqual([]);
      expect(yield* host.buildView("code-fence", "fence-card")).toContain("Fence card");
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("a plugin turned off in saved settings starts off", () =>
    Effect.gen(function* () {
      yield* installFixture();
      const host = yield* PluginHost.PluginHost;
      const plugins = yield* host.list();
      expect(plugins.find((plugin) => plugin.id === "hello")?.disabled).toBe(true);
      const error = yield* host.buildView("hello", "greeting").pipe(Effect.flip);
      expect(error.reason).toBe("disabled");
    }).pipe(
      Effect.provide(
        makeLayer({
          plugins: { installed: { hello: { fromMarketplace: false, enabled: false } } },
        }),
      ),
    ),
  );

  it.live("publishes project overrides without restarting the shared worker", () =>
    Effect.gen(function* () {
      const host = yield* PluginHost.PluginHost;
      const settings = yield* ServerSettings.ServerSettingsService;
      const pluginId = "counter";
      const firstProject = ProjectId.make("first");
      const secondProject = ProjectId.make("second");
      const thirdProject = ProjectId.make("third");
      const counter = { pluginId, method: "increment" };
      yield* writePlugin(pluginId, {
        "plugin.json": manifest(pluginId, {
          server: "server.ts",
          views: [
            {
              id: "main",
              title: "Counter",
              icon: "puzzle",
              entry: "View.tsx",
              placements: ["side-panel"],
            },
          ],
        }),
        "server.ts":
          "export default () => { let count = 0; return { increment: () => ++count }; };",
        "View.tsx": "export default function View() { return null; }",
      });
      const updates = yield* host.changes.pipe(Stream.toQueue({ capacity: "unbounded" }));
      const [initial] = yield* Queue.take(updates);
      expect(initial?.disabledIn).toBeUndefined();
      expect(yield* host.call({ ...counter, projectId: firstProject })).toBe(1);

      yield* Effect.forEach(
        [firstProject, secondProject],
        (projectId) => host.setProjectEnabled({ pluginId, projectId, enabled: false }),
        { concurrency: "unbounded" },
      );
      let [changed] = yield* Queue.take(updates);
      while (changed?.disabledIn?.length !== 2) [changed] = yield* Queue.take(updates);
      expect(changed?.disabledIn).toEqual(expect.arrayContaining([firstProject, secondProject]));
      expect((yield* settings.getSettings).plugins.installed[pluginId]).toMatchObject({
        enabled: true,
        disabledIn: expect.arrayContaining([firstProject, secondProject]),
      });
      expect((yield* host.buildView(pluginId, "main", firstProject).pipe(Effect.flip)).reason).toBe(
        "disabled",
      );
      const blockedCall = yield* host
        .call({ ...counter, projectId: firstProject })
        .pipe(Effect.asVoid, Effect.flip);
      expect(blockedCall.reason).toBe("disabled");
      expect(yield* host.call({ ...counter, projectId: thirdProject })).toBe(2);
      expect(yield* host.call(counter)).toBe(3);

      yield* host.setEnabled({ pluginId, enabled: false });
      const [machineDisabled] = yield* host.list();
      expect(machineDisabled && isPluginEnabledForProject(machineDisabled, thirdProject)).toBe(
        false,
      );
      yield* host.setEnabled({ pluginId, enabled: true });
      const [machineEnabled] = yield* host.list();
      expect(machineEnabled && isPluginEnabledForProject(machineEnabled, firstProject)).toBe(false);
      yield* host.setProjectEnabled({ pluginId, projectId: firstProject, enabled: true });
      const [reenabled] = yield* host.list();
      expect(reenabled?.disabledIn).toEqual([secondProject]);
      expect(yield* host.buildView(pluginId, "main", firstProject)).toContain("function View");
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.live("saves where a view shows, only among the placements it allows", () =>
    Effect.gen(function* () {
      const host = yield* PluginHost.PluginHost;
      const settings = yield* ServerSettings.ServerSettingsService;
      const pluginId = "mover";
      yield* writePlugin(pluginId, {
        "plugin.json": manifest(pluginId, {
          views: [
            {
              id: "main",
              title: "Mover",
              icon: "puzzle",
              entry: "View.tsx",
              placements: ["side-panel", "page", "home-widget"],
            },
          ],
        }),
        "View.tsx": "export default function View() { return null; }",
      });
      const viewOf = (info: (typeof listed)[number] | undefined) => info?.manifest?.views?.[0];
      const listed = yield* host.list();

      yield* host.setViewPlacements({
        pluginId,
        viewId: "main",
        placements: ["page", "status-item"],
      });
      const [moved] = yield* host.list();
      expect(moved?.viewPlacements).toEqual({ main: ["page"] });
      expect(pluginViewPlacements(moved!, viewOf(moved)!)).toEqual(["page"]);
      expect((yield* settings.getSettings).plugins.installed[pluginId]?.viewPlacements).toEqual({
        main: ["page"],
      });

      // A pin from chat saves the view's chat input; an oversized one is refused.
      yield* host.setViewPlacements({
        pluginId,
        viewId: "main",
        placements: ["page"],
        input: { boardId: "b1" },
      });
      expect((yield* host.list())[0]?.viewInputs).toEqual({ main: { boardId: "b1" } });
      const oversized = yield* host
        .setViewPlacements({
          pluginId,
          viewId: "main",
          placements: ["page"],
          input: "x".repeat(5_000),
        })
        .pipe(Effect.flip);
      expect(oversized.reason).toBe("invalid-input");

      const disallowed = yield* host
        .setViewPlacements({ pluginId, viewId: "main", placements: ["status-item"] })
        .pipe(Effect.flip);
      expect(disallowed.reason).toBe("not-found");
      const missing = yield* host
        .setViewPlacements({ pluginId, viewId: "nope", placements: ["page"] })
        .pipe(Effect.flip);
      expect(missing.reason).toBe("not-found");

      yield* host.setViewPlacements({
        pluginId,
        viewId: "main",
        placements: ["side-panel", "page", "home-widget"],
      });
      const [reset] = yield* host.list();
      expect(reset?.viewPlacements).toBeUndefined();
      expect(viewOf(listed[0]) && pluginViewPlacements(reset!, viewOf(listed[0])!)).toEqual([
        "side-panel",
        "page",
        "home-widget",
      ]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("deletes a plugin's folder, cache and record, and never a path outside it", () =>
    Effect.gen(function* () {
      yield* installFixture();
      yield* writePlugin(".drafts/thread-1/draft", { "plugin.json": manifest("draft") });
      const host = yield* PluginHost.PluginHost;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const settings = yield* ServerSettings.ServerSettingsService;
      const { pluginsDir, pluginCacheDir } = yield* ServerConfig.ServerConfig;
      yield* host.call({ pluginId: "hello", method: "greet" });
      yield* host.setEnabled({ pluginId: "hello", enabled: false });

      for (const pluginId of ["", ".", "..", ".drafts", "../hello", "hello/views", "C:", "nope"]) {
        const error = yield* host.remove(pluginId).pipe(Effect.flip);
        expect(error.reason).toBe("not-found");
      }
      expect(yield* fs.exists(path.join(pluginsDir, ".drafts", "thread-1", "draft"))).toBe(true);

      yield* host.remove("hello");
      expect(yield* fs.exists(path.join(pluginsDir, "hello"))).toBe(false);
      expect(yield* fs.exists(path.join(pluginCacheDir, "hello"))).toBe(false);
      expect(yield* fs.exists(pluginsDir)).toBe(true);
      expect((yield* settings.getSettings).plugins.installed).toEqual({});
      expect((yield* host.list()).map((plugin) => plugin.id)).not.toContain("hello");
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("checks a plugin as text naming each field, and reload restarts its worker", () =>
    Effect.gen(function* () {
      yield* installFixture();
      const host = yield* PluginHost.PluginHost;
      expect((yield* host.check("hello")).findings).toEqual([]);

      yield* writePlugin("broken", {
        "plugin.json": manifest("broken", {
          server: "server.ts",
          views: [{ id: "a", title: "A", icon: "box", entry: "views/A.tsx", placements: ["page"] }],
        }),
        "server.ts": "export default () => ({ ok: ( => 1 })",
        "skills/other/SKILL.md": "",
      });
      const { findings } = yield* host.check("broken");
      expect(findings.map((finding) => finding.where)).toEqual([
        "views[0].entry",
        "server",
        "skills/other",
      ]);
      yield* writePlugin("bad-manifest", { "plugin.json": manifest("other") });
      expect((yield* host.check("bad-manifest")).findings).toMatchObject([
        { level: "error", where: "plugin.json", message: expect.stringContaining("folder name") },
      ]);
      expect((yield* host.check("../hello").pipe(Effect.flip)).reason).toBe("not-found");

      yield* writePlugin("counter", {
        "plugin.json": manifest("counter", { server: "server.ts" }),
        "server.ts": "let n = 0; export default () => ({ next: () => ++n });",
      });
      yield* host.list();
      expect(yield* host.call({ pluginId: "counter", method: "next" })).toBe(1);
      expect(yield* host.call({ pluginId: "counter", method: "next" })).toBe(2);
      expect((yield* host.reload("counter")).error).toBeUndefined();
      expect(yield* host.call({ pluginId: "counter", method: "next" })).toBe(1);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("plugin server code writes and reads each scope, only its own, across a restart", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-plugins-storage-test-" });
      const scopes = { projectId: "project-1", threadId: "thread:mcp:1" };

      yield* Effect.gen(function* () {
        yield* installStoragePlugin("hello");
        yield* installStoragePlugin("other");
        const host = yield* PluginHost.PluginHost;
        const url = yield* host.call({
          pluginId: "hello",
          method: "write",
          input: { ...scopes, text: "from hello" },
        });
        expect(url).toBe("/api/plugins/hello/storage/thread%3Athread%3Amcp%3A1/note.txt");
        yield* host.call({ pluginId: "other", method: "write", input: { ...scopes, text: "b" } });

        const escape = yield* host
          .call({ pluginId: "hello", method: "escape" })
          .pipe(Effect.asVoid, Effect.flip);
        expect(escape.message).toContain("storage name");
      }).pipe(Effect.provide(layerHost(baseDir)));

      // A new host on the same folder is a restart: new workers, the same data.
      yield* Effect.gen(function* () {
        const host = yield* PluginHost.PluginHost;
        expect(yield* host.call({ pluginId: "hello", method: "read", input: scopes })).toEqual({
          plugin: "plugin from hello",
          project: "project from hello",
          thread: "thread from hello",
          file: "file from hello",
        });
        expect(yield* host.call({ pluginId: "other", method: "read", input: scopes })).toEqual({
          plugin: "plugin b",
          project: "project b",
          thread: "thread b",
          file: "file b",
        });

        const storage = yield* PluginStorage.PluginStorage;
        yield* storage.removeScope(`thread:${scopes.threadId}`);
        expect(yield* host.call({ pluginId: "hello", method: "read", input: scopes })).toEqual({
          plugin: "plugin from hello",
          project: "project from hello",
        });
      }).pipe(Effect.provide(layerHost(baseDir)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  const agentToolPlugin = {
    "plugin.json": manifest("tasks", {
      server: "server.mjs",
      agentTools: [
        {
          name: "add",
          description: "Add a task.",
          input: {
            type: "object",
            properties: { title: { type: "string" } },
            required: ["title"],
          },
        },
        { name: "spin", description: "Never answers." },
        { name: "sleeper", description: "Starts a process and waits." },
      ],
    }),
    "server.mjs": `export default (api) => ({
  add: async (input, { progress }) => {
    progress("adding");
    progress("saved");
    return { added: input.title };
  },
  spin: () => { for (;;) {} },
  sleeper: (_input, { progress }) => {
    const child = api.spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"]);
    progress(String(child.pid));
    return new Promise(() => {});
  },
});`,
  };

  it.live("runs agent tools with progress, checked input and a time limit", () =>
    Effect.gen(function* () {
      yield* writePlugin("tasks", agentToolPlugin);
      const host = yield* PluginHost.PluginHost;
      const progress: Array<string> = [];
      const added = yield* host.callAgentTool(
        { pluginId: "tasks", tool: "add", input: { title: "Ship" } },
        (message) => progress.push(message),
      );
      expect(added).toEqual({ added: "Ship" });
      expect(progress).toEqual(["adding", "saved"]);

      const invalid = yield* host
        .callAgentTool({ pluginId: "tasks", tool: "add", input: { title: 3 } })
        .pipe(Effect.asVoid, Effect.flip);
      expect(invalid.reason).toBe("invalid-input");
      expect(invalid.message).toContain("input.title: expected string, got integer");

      const late = yield* host
        .callAgentTool({ pluginId: "tasks", tool: "spin", input: {} })
        .pipe(Effect.asVoid, Effect.flip);
      expect(late.reason).toBe("timeout");
      expect(late.message).toContain("Longer work belongs in a workflow");
      // The stuck worker was ended; the next call starts a fresh one.
      expect(
        yield* host.callAgentTool({ pluginId: "tasks", tool: "add", input: { title: "Again" } }),
      ).toEqual({ added: "Again" });

      expect(
        (yield* host
          .callAgentTool({ pluginId: "tasks", tool: "missing", input: {} })
          .pipe(Effect.asVoid, Effect.flip)).reason,
      ).toBe("not-found");
      yield* host.setEnabled({ pluginId: "tasks", enabled: false });
      expect(
        (yield* host
          .callAgentTool({ pluginId: "tasks", tool: "add", input: { title: "x" } })
          .pipe(Effect.asVoid, Effect.flip)).reason,
      ).toBe("disabled");
    }).pipe(Effect.provide(layerTest)),
  );

  it.live.skipIf(!NodeFS.existsSync("/proc"))(
    "cancelling an agent tool ends its worker and the processes it spawned",
    () =>
      Effect.gen(function* () {
        yield* writePlugin("tasks", agentToolPlugin);
        const host = yield* PluginHost.PluginHost;
        const pid = yield* Deferred.make<number>();
        const fiber = yield* host
          .callAgentTool({ pluginId: "tasks", tool: "sleeper", input: {} }, (message) =>
            Deferred.doneUnsafe(pid, Effect.succeed(Number(message))),
          )
          .pipe(Effect.forkChild);
        const child = yield* Deferred.await(pid);
        yield* Fiber.interrupt(fiber);
        // Gone, or a zombie nobody reaps now that its worker ended.
        const dead = () => {
          try {
            return NodeFS.readFileSync(`/proc/${child}/stat`, "utf8").split(" ")[2] === "Z";
          } catch {
            return true;
          }
        };
        // The killed process is not this test's child, so no event marks its exit; poll briefly.
        yield* Effect.sync(dead).pipe(
          // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- no event marks another process's exit
          Effect.tap(() => Effect.sleep(Duration.millis(20))),
          Effect.repeat({ until: (isDead) => isDead, times: 100 }),
        );
        expect(dead()).toBe(true);
      }).pipe(Effect.provide(layerTest)),
  );

  it.live(
    "a tool waiting on the user gets its thread, outlives the time limit, and stops with its turn",
    () =>
      Effect.gen(function* () {
        yield* writePlugin("asker", {
          "plugin.json": manifest("asker", {
            server: "server.mjs",
            agentTools: [{ name: "ask", description: "Asks the user." }],
          }),
          "server.mjs": `export default (api) => ({
  ask: (_input, { threadId }) => api.ui.requestInput({ threadId, rendererId: "form", title: "Pick" }),
});`,
        });
        const host = yield* PluginHost.PluginHost;
        const asked = yield* Queue.unbounded<unknown>();
        const stopped = yield* Deferred.make<void>();
        let answerAfter = Duration.seconds(2);
        yield* host.provideApi("ui", (_op, args) =>
          Queue.offer(asked, args).pipe(
            // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the live plugin worker must wait past its execution deadline
            Effect.andThen(Effect.sleep(answerAfter)),
            Effect.as({ status: "submitted", value: "b" }),
            Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
          ),
        );
        const call = host.callAgentTool({
          pluginId: "asker",
          tool: "ask",
          input: {},
          threadId: "thread-1",
        });
        // Answered after 2 s, past the 1.5 s limit: time waiting on the user does not count.
        expect(yield* call).toEqual({ status: "submitted", value: "b" });
        expect(yield* Queue.take(asked)).toMatchObject({
          threadId: "thread-1",
          rendererId: "form",
        });

        answerAfter = Duration.minutes(5);
        const fiber = yield* Effect.forkChild(call);
        yield* Queue.take(asked);
        yield* Fiber.interrupt(fiber);
        yield* Deferred.await(stopped);
      }).pipe(Effect.provide(layerTest)),
  );

  it.live("plugin_check reports declared tools without a handler and oversized tool text", () =>
    Effect.gen(function* () {
      yield* writePlugin("tools", {
        "plugin.json": manifest("tools", {
          server: "server.mjs",
          agentTools: [{ name: "missing", description: "x".repeat(250) }],
        }),
        "server.mjs": "export default () => ({});",
      });
      const { findings } = yield* (yield* PluginHost.PluginHost).check("tools");
      expect(findings.map((finding) => [finding.level, finding.where])).toEqual([
        ["warning", "agentTools[0].description"],
        ["error", "server"],
      ]);
      expect(findings[1]?.message).toContain('"missing" is declared in plugin.json');
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("a draft copy of a kept plugin runs apart from it until Keep or Discard", () =>
    Effect.gen(function* () {
      yield* installStoragePlugin("notes");
      const host = yield* PluginHost.PluginHost;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      const scopes = { projectId: "project-1", threadId: "thread-1" };
      yield* host.call({ pluginId: "notes", method: "write", input: { ...scopes, text: "kept" } });

      const draft = yield* host.createDraft("thread-1", "notes");
      expect(draft).toEqual({
        pluginId: "notes@thread-1",
        folder: path.join(pluginsDir, ".drafts", "thread-1", "notes"),
      });
      expect(yield* fs.exists(path.join(draft.folder, "plugin.json"))).toBe(true);
      expect((yield* host.check(draft.pluginId)).findings).toEqual([]);

      // Acceptance (#49): a draft copy cannot change the kept plugin's storage.
      yield* host.call({
        pluginId: draft.pluginId,
        method: "write",
        input: { ...scopes, text: "draft" },
      });
      expect(yield* host.call({ pluginId: "notes", method: "read", input: scopes })).toMatchObject({
        plugin: "plugin kept",
        thread: "thread kept",
      });

      expect((yield* host.keepDraft({ pluginId: draft.pluginId }).pipe(Effect.flip)).reason).toBe(
        "already-exists",
      );
      expect(yield* host.keepDraft({ pluginId: draft.pluginId, overwrite: true })).toEqual({
        pluginId: "notes",
      });
      expect(yield* fs.exists(path.join(pluginsDir, ".drafts", "thread-1"))).toBe(false);
      const plugins = yield* host.list();
      expect(plugins.map((plugin) => plugin.id)).toEqual(["notes"]);
      // Kept plugin storage survives Keep; the draft's scratch storage went with it.
      expect(yield* host.call({ pluginId: "notes", method: "read", input: scopes })).toMatchObject({
        plugin: "plugin kept",
      });

      // MCP-started threads have ids like `mcp:<uuid>`; `:` is written `~` on disk.
      const mcp = yield* host.createDraft("mcp:abc", "board");
      expect(mcp.pluginId).toBe("board@mcp~abc");
      expect(mcp.folder).toBe(path.join(pluginsDir, ".drafts", "mcp~abc", "board"));
      expect((yield* host.list()).find((plugin) => plugin.id === mcp.pluginId)?.draftThreadId).toBe(
        "mcp:abc",
      );
      yield* host.removeThreadDrafts("mcp:abc");
      expect(yield* fs.exists(path.join(pluginsDir, ".drafts", "mcp~abc"))).toBe(false);

      const fresh = yield* host.createDraft("thread-2", "board");
      expect(yield* fs.readDirectory(fresh.folder)).toEqual([]);
      yield* host.createDraft("thread-2", "other");
      yield* host.discardDraft("board@thread-2");
      expect(yield* fs.exists(fresh.folder)).toBe(false);
      yield* host.removeThreadDrafts("thread-2");
      expect(yield* fs.exists(path.join(pluginsDir, ".drafts", "thread-2"))).toBe(false);

      // Remove old drafts: only drafts with nothing changed in a week, empty new ones kept.
      const stale = yield* host.createDraft("thread-3", "notes");
      yield* host.createDraft("thread-4", "notes");
      yield* host.createDraft("thread-4", "empty");
      const weekAgo = DateTime.toDateUtc(DateTime.subtract(yield* DateTime.now, { days: 8 }));
      for (const name of [...(yield* fs.readDirectory(stale.folder, { recursive: true })), ""]) {
        yield* fs.utimes(path.join(stale.folder, name), weekAgo, weekAgo);
      }
      expect(yield* host.removeOldDrafts()).toBe(1);
      expect(yield* fs.exists(stale.folder)).toBe(false);
      expect((yield* host.list()).map((plugin) => plugin.id)).toContain("notes@thread-4");
      expect((yield* host.list()).map((plugin) => plugin.id)).toContain("empty@thread-4");

      for (const key of ["notes", "../x@thread-1", "notes@../..", "notes@a:b"]) {
        expect((yield* host.discardDraft(key).pipe(Effect.flip)).reason).toBe("not-found");
      }
      expect((yield* host.createDraft("a/b", "notes").pipe(Effect.flip)).reason).toBe("not-found");
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("lists a brand only when its files check out, and plugin_check names each problem", () =>
    Effect.gen(function* () {
      const theme = JSON.stringify({
        name: "River",
        appearance: "light",
        canvas: "#FBF7F0",
        accent: "#F93F12",
        variants: { dark: { background: "#050618" } },
      });
      const brand = {
        name: "River",
        logo: "brand/logo.svg",
        theme: "brand/theme.json",
        fonts: [{ family: "River Sans", file: "brand/river.woff2", weight: 400 }],
      };
      yield* writePlugin("river", {
        "plugin.json": manifest("river", { brand }),
        "brand/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
        "brand/theme.json": theme,
        "brand/river.woff2": "font",
      });
      yield* writePlugin("broken-brand", {
        "plugin.json": manifest("broken-brand", {
          brand: { ...brand, logo: "brand/logo.png", fonts: [{ family: "X", file: "x.woff2" }] },
        }),
        "brand/logo.png": "png",
        "brand/theme.json": JSON.stringify({
          name: "Remote",
          appearance: "dark",
          canvas: "#000000",
          accent: "#ffffff",
          css: "body { background: url(https://example.com/a.png); }",
        }),
      });
      yield* writePlugin("remote-font", {
        "plugin.json": manifest("remote-font", {
          brand: { ...brand, fonts: [{ family: "X", file: "https://fonts.example/x.woff2" }] },
        }),
      });
      const host = yield* PluginHost.PluginHost;
      const plugins = yield* host.list();
      const river = plugins.find((plugin) => plugin.id === "river");
      expect(river?.brand).toEqual({
        name: "River",
        logoUrl: "/api/plugins/river/brand/brand/logo.svg",
        faviconUrl: "/api/plugins/river/brand/brand/logo.svg",
        themeUrl: "/api/plugins/river/brand/brand/theme.json",
        fonts: [
          { family: "River Sans", url: "/api/plugins/river/brand/brand/river.woff2", weight: 400 },
        ],
      });
      expect((yield* host.check("river")).findings).toEqual([]);

      expect(plugins.find((plugin) => plugin.id === "broken-brand")?.brand).toBeUndefined();
      expect((yield* host.check("broken-brand")).findings).toEqual(
        expect.arrayContaining([
          { level: "error", where: "brand.logo", message: "must be an SVG file." },
          {
            level: "error",
            where: "brand.fonts[0].file",
            message: "x.woff2 is not in the plugin folder.",
          },
          {
            level: "error",
            where: "brand.theme",
            message: "its CSS loads files from the network; airgapped machines cannot.",
          },
          {
            level: "warning",
            where: "brand.theme",
            message: 'has no "variants.light", so the brand looks the same in light mode.',
          },
        ]),
      );
      const remote = (yield* host.check("remote-font")).findings;
      expect(remote).toHaveLength(1);
      expect(remote[0]?.message).toContain("not a URL");

      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      expect(yield* host.brandFile("river", "brand/logo.svg")).toBe(
        path.join(pluginsDir, "river", "brand/logo.svg"),
      );
      expect(yield* host.brandFile("river", "plugin.json")).toBeUndefined();
      expect(yield* host.brandFile("river", "../river/plugin.json")).toBeUndefined();
      const draft = yield* host.createDraft("brand-preview", "river");
      expect(
        (yield* host.list()).find((plugin) => plugin.id === draft.pluginId)?.brand,
      ).toBeUndefined();
      expect((yield* host.previewBrand(draft.pluginId))?.name).toBe("River");
      expect(yield* host.brandFile(draft.pluginId, "brand/logo.svg")).toBeUndefined();
      expect(yield* host.brandFile(draft.pluginId, "brand/logo.svg", true)).toBe(
        path.join(draft.folder, "brand/logo.svg"),
      );
      expect(yield* host.brandFile(draft.pluginId, "../river/plugin.json", true)).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("lists a brand's extra themes by id and checks each one like the default", () =>
    Effect.gen(function* () {
      const theme = (name: string) =>
        JSON.stringify({
          name,
          appearance: "light",
          canvas: "#FBF7F0",
          accent: "#F93F12",
          variants: { dark: { canvas: "#161616" } },
        });
      const brand = {
        name: "Pond",
        logo: "brand/logo.svg",
        theme: "brand/theme.json",
        themes: ["brand/Charcoal.json", "themes/sumi-ink.json"],
      };
      yield* writePlugin("pond", {
        "plugin.json": manifest("pond", { brand }),
        "brand/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
        "brand/theme.json": theme("Pond"),
        "brand/Charcoal.json": theme("Pond Charcoal"),
        "themes/sumi-ink.json": theme("Pond Sumi"),
      });
      yield* writePlugin("bad-themes", {
        "plugin.json": manifest("bad-themes", {
          brand: { ...brand, themes: ["brand/extra.json", "other/extra.json", "brand/gone.json"] },
        }),
        "brand/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
        "brand/theme.json": theme("Bad"),
        "brand/extra.json": "{ not json",
        "other/extra.json": theme("Twin"),
      });
      const host = yield* PluginHost.PluginHost;
      const plugins = yield* host.list();

      expect(plugins.find((plugin) => plugin.id === "pond")?.brand?.themes).toEqual([
        { id: "pond-charcoal", url: "/api/plugins/pond/brand/brand/Charcoal.json" },
        { id: "pond-sumi-ink", url: "/api/plugins/pond/brand/themes/sumi-ink.json" },
      ]);
      expect((yield* host.check("pond")).findings).toEqual([]);
      expect(yield* host.brandFile("pond", "themes/sumi-ink.json")).toBeDefined();

      expect(plugins.find((plugin) => plugin.id === "bad-themes")?.brand).toBeUndefined();
      const findings = (yield* host.check("bad-themes")).findings;
      expect(findings).toEqual(
        expect.arrayContaining([
          {
            level: "error",
            where: "brand.themes[2]",
            message: "brand/gone.json is not in the plugin folder.",
          },
          {
            level: "error",
            where: "brand.themes[1]",
            message: 'gives the theme id "bad-themes-extra" twice; theme file names must differ.',
          },
        ]),
      );
      expect(
        findings.some(
          (finding) =>
            finding.where === "brand.themes[0]" && finding.message.startsWith("not a theme file"),
        ),
      ).toBe(true);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("seeds the shipped Kawa plugin once, keeps a delete, and restores it on request", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const bundledPluginsDir = path.join(import.meta.dirname, "../../bundled-plugins");
      const startHost = PluginHost.make({ bundledPluginsDir });

      const host = yield* startHost;
      const kawa = (yield* host.list()).find((plugin) => plugin.id === "kawa");
      expect(kawa?.brand?.name).toBe("Kawa");
      expect(kawa?.brand?.themes?.map((theme) => theme.id)).toEqual(["kawa-sumi"]);
      expect((yield* host.check("kawa")).findings).toEqual([]);

      const folder = path.join(config.pluginsDir, "kawa");
      const manifest = path.join(folder, "plugin.json");
      const oldManifest =
        '{\n  "id": "kawa",\n  "name": "Kawa",\n  "description": "The Kawa brand for Tonicode: many koi, one river. Name, logo, theme and the pond widget.",\n  "version": "1.3.0",\n  "server": "server/index.ts",\n  "brand": {\n    "name": "Kawa",\n    "logo": "brand/logo.svg",\n    "favicon": "brand/favicon.svg",\n    "theme": "brand/theme.json",\n    "themes": ["brand/sumi.json"]\n  },\n  "views": [\n    {\n      "id": "pond",\n      "title": "Kawa pond",\n      "icon": "waves",\n      "entry": "views/Pond.tsx",\n      "placements": ["home-widget"]\n    }\n  ]\n}\n';
      for (const file of [
        "ZenMaruGothic-Latin-Regular.woff2",
        "ZenMaruGothic-Latin-Bold.woff2",
        "OFL-ZenMaruGothic.txt",
      ]) {
        yield* fs.remove(path.join(folder, "brand", file));
      }
      const themePath = path.join(folder, "brand", "theme.json");
      const customized = (yield* fs.readFileString(themePath)) + "\n";
      yield* fs.writeFileString(themePath, customized);
      yield* fs.writeFileString(path.join(config.pluginsDir, ".seeded-kawa"), "");
      yield* fs.writeFileString(manifest, oldManifest);
      const upgraded = yield* startHost;
      const upgradedKawa = (yield* upgraded.list()).find((plugin) => plugin.id === "kawa");
      expect(upgradedKawa?.brand?.fonts.map((font) => font.weight)).toEqual([400, 700]);
      expect(upgradedKawa?.brand?.vocabulary?.project?.other).toBe("Tributaries");
      expect(yield* fs.readFileString(themePath)).toBe(customized);
      const editedManifest = oldManifest.replace('"name": "Kawa"', '"name": "My Kawa"');
      yield* fs.writeFileString(manifest, editedManifest);
      yield* startHost;
      expect(yield* fs.readFileString(manifest)).toBe(editedManifest);

      yield* upgraded.remove("kawa");
      const restarted = yield* startHost;
      expect((yield* restarted.list()).map((plugin) => plugin.id)).not.toContain("kawa");
      expect(yield* fs.exists(path.join(config.pluginsDir, "kawa"))).toBe(false);

      yield* restarted.restoreBundled("kawa");
      expect((yield* restarted.list()).map((plugin) => plugin.id)).toContain("kawa");
      expect((yield* restarted.restoreBundled("hello").pipe(Effect.flip)).reason).toBe("not-found");
    }).pipe(Effect.provide(layerTest)),
  );
});
