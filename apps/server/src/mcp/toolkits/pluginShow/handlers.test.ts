import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId, type PluginInfo } from "@t3tools/contracts";
import { pluginViewFromToolItem } from "@t3tools/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as PluginHost from "../../../plugins/PluginHost.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const scope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("plugin-show-environment"),
  requestNamespace: "plugin-show-session",
  thread: {
    threadId: ThreadId.make("plugin-show-thread"),
    providerSessionId: "plugin-show-session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "plugin-show", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "plugin-show", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const plugins: ReadonlyArray<PluginInfo> = [
  {
    id: "quota",
    revision: "1",
    manifest: {
      id: "quota",
      name: "Quota",
      description: "",
      version: "1.0.0",
      views: [
        { id: "meter", title: "Meter", icon: "gauge", entry: "Meter.tsx", placements: ["chat"] },
        { id: "panel", title: "Panel", icon: "gauge", entry: "P.tsx", placements: ["side-panel"] },
      ],
    },
  },
  {
    id: "off",
    revision: "1",
    disabled: true,
    manifest: {
      id: "off",
      name: "Off",
      description: "",
      version: "1.0.0",
      views: [{ id: "meter", title: "Meter", icon: "gauge", entry: "M.tsx", placements: ["chat"] }],
    },
  },
  {
    id: "moved",
    revision: "1",
    viewPlacements: { meter: ["side-panel"] },
    manifest: {
      id: "moved",
      name: "Moved",
      description: "",
      version: "1.0.0",
      views: [
        {
          id: "meter",
          title: "Meter",
          icon: "gauge",
          entry: "M.tsx",
          placements: ["chat", "side-panel"],
        },
      ],
    },
  },
];

const call = (args: Record<string, unknown>) =>
  Effect.flatMap(McpServer.McpServer, (server) =>
    server.callTool({ name: "plugin_show", arguments: args }),
  ).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, client),
  );

const layer = McpHttpServer.layerPluginShowToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(Layer.mock(PluginHost.PluginHost)({ list: () => Effect.succeed(plugins) })),
  Layer.provide(
    Layer.mock(Orchestrator.OrchestratorV2)({ getThreadShell: () => Effect.succeed(null) }),
  ),
);

it.effect("places a chat view in the thread, readable from every provider's tool row", () =>
  Effect.gen(function* () {
    const result = yield* call({ pluginId: "quota", viewId: "meter", input: { team: "core" } });
    const expected = { pluginId: "quota", viewId: "meter", input: { team: "core" } };
    expect(
      pluginViewFromToolItem({ toolName: "t3-code.plugin_show", output: result.structuredContent }),
    ).toEqual(expected);
    expect(
      pluginViewFromToolItem({ toolName: "mcp__t3-code__plugin_show", output: result.content }),
    ).toEqual(expected);
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses what it cannot show, saying how to fix it", () =>
  Effect.gen(function* () {
    const refusal = (args: Record<string, unknown>) =>
      call(args).pipe(
        Effect.map((result) => (result.isError ? JSON.stringify(result.content) : "shown")),
      );
    expect(yield* refusal({ pluginId: "nope", viewId: "meter" })).toContain(
      "Plugins: quota, off, moved",
    );
    expect(yield* refusal({ pluginId: "off", viewId: "meter" })).toContain("turned off");
    expect(yield* refusal({ pluginId: "quota", viewId: "gone" })).toContain("Views: meter, panel");
    expect(yield* refusal({ pluginId: "quota", viewId: "panel" })).toContain(
      "to its placements in plugin.json",
    );
    expect(yield* refusal({ pluginId: "moved", viewId: "meter" })).toContain(
      "turned that off in Settings > Plugins",
    );
    expect(
      yield* refusal({ pluginId: "quota", viewId: "meter", input: { blob: "x".repeat(5_000) } }),
    ).toContain("Pass an id");
  }).pipe(Effect.provide(layer)),
);
