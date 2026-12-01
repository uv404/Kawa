import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import type * as McpClient from "../mcpClient/McpClient.ts";
import * as ClaudeMcpServers from "../provider/ClaudeMcpServers.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Connectors from "./Connectors.ts";
import * as PluginHost from "./PluginHost.ts";
import * as PluginMcp from "./PluginMcp.ts";
import * as PluginStorage from "./PluginStorage.ts";

const fixtures = new URL("../../test/fixtures/", import.meta.url).pathname;
const launches: Record<string, McpClient.McpServerLaunch> = {
  echo: {
    transport: "stdio",
    command: process.execPath,
    args: [`${fixtures}mcp/echo-server.cjs`],
    env: {},
  },
  // A server whose process exits at once: connecting fails.
  broken: { transport: "stdio", command: process.execPath, args: ["-e", "0"], env: {} },
};

const launchInputs: Array<unknown> = [];

const layerTest = PluginMcp.layer.pipe(
  Layer.provideMerge(
    Layer.effect(PluginHost.PluginHost, PluginHost.make({ callTimeout: Duration.seconds(9) })),
  ),
  Layer.provide(
    Layer.mock(ClaudeMcpServers.ClaudeMcpServers)({
      launch: (name, input) =>
        Effect.sync(() => {
          launchInputs.push(input);
          return launches[name];
        }),
    }),
  ),
  Layer.provideMerge(
    Connectors.layer.pipe(
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(FetchHttpClient.layer),
    ),
  ),
  Layer.provideMerge(PluginStorage.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-plugin-mcp-test-" })),
  Layer.provideMerge(ServerSettings.layerTest({})),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const install = Effect.fn("install")(function* (mcpServers: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { pluginsDir } = yield* ServerConfig.ServerConfig;
  const folder = path.join(pluginsDir, "mcp-demo");
  yield* fs.makeDirectory(pluginsDir, { recursive: true });
  yield* fs.copy(path.join(fixtures, "plugins/mcp-demo"), folder);
  const manifest = JSON.parse(yield* fs.readFileString(path.join(folder, "plugin.json")));
  yield* fs.writeFileString(
    path.join(folder, "plugin.json"),
    JSON.stringify({ ...manifest, mcpServers }),
  );
  yield* fs.writeFileString(
    path.join(folder, "server/index.ts"),
    `export default (api) => ({
      tools: async () => (await api.mcp.tools("echo")).map((tool) => tool.name),
      echo: (input) =>
        api.mcp.call(input.server ?? "echo", "echo", { text: input.text }, { projectId: input.projectId }),
    });`,
  );
});

it.live("plugin server code lists and calls a fixture MCP server's tools", () =>
  Effect.gen(function* () {
    yield* install(["echo", "broken", "missing"]);
    const host = yield* PluginHost.PluginHost;
    expect(yield* host.call({ pluginId: "mcp-demo", method: "tools" })).toEqual(["echo"]);
    expect(
      yield* host.call({ pluginId: "mcp-demo", method: "echo", input: { text: "hello" } }),
    ).toMatchObject({ content: [{ type: "text", text: "echo: hello" }] });

    const missing = yield* host
      .call({ pluginId: "mcp-demo", method: "echo", input: { server: "missing", text: "x" } })
      .pipe(Effect.asVoid, Effect.flip);
    expect(missing.message).toContain("needs missing");

    // A server that fails to connect fails the call with text; the plugin keeps working.
    const broken = yield* host
      .call({ pluginId: "mcp-demo", method: "echo", input: { server: "broken", text: "x" } })
      .pipe(Effect.asVoid, Effect.flip);
    expect(broken.message).toContain("broken:");
    expect(yield* host.call({ pluginId: "mcp-demo", method: "tools" })).toEqual(["echo"]);
  }).pipe(Effect.provide(layerTest)),
);

it.live("a plugin can only call servers it names in mcpServers", () =>
  Effect.gen(function* () {
    yield* install([]);
    const host = yield* PluginHost.PluginHost;
    const error = yield* host
      .call({ pluginId: "mcp-demo", method: "tools" })
      .pipe(Effect.asVoid, Effect.flip);
    expect(error.message).toContain('add it to "mcpServers"');
  }).pipe(Effect.provide(layerTest)),
);

it.live("calls reuse one running server and pass the project to the server list", () =>
  Effect.gen(function* () {
    yield* install(["echo"]);
    const host = yield* PluginHost.PluginHost;
    const pidOf = (projectId?: string) =>
      host
        .call({ pluginId: "mcp-demo", method: "echo", input: { text: "x", projectId } })
        .pipe(
          Effect.map(
            (result) => (result as { structuredContent: { pid: number } }).structuredContent.pid,
          ),
        );
    launchInputs.length = 0;
    const first = yield* pidOf("project-1");
    expect(yield* pidOf("project-1")).toBe(first);
    expect(launchInputs).toEqual([{ projectId: "project-1" }, { projectId: "project-1" }]);
  }).pipe(Effect.provide(layerTest)),
);
