import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type PluginInfo,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";

import * as PluginHost from "../plugins/PluginHost.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import { activeAgentTools, entryForCaller, entryForThread } from "./PluginAgentTools.ts";

const plugin = (id: string, extra: Partial<PluginInfo> = {}): PluginInfo => ({
  id,
  revision: "1",
  manifest: {
    id,
    name: id,
    description: "",
    version: "1.0.0",
    agentTools: [{ name: "add_card", description: "Add a card." }],
  },
  ...extra,
});

describe("activeAgentTools", () => {
  it("lists tools of plugins that are on as <pluginId>__<name>, even when they failed", () => {
    const tools = activeAgentTools([
      plugin("kanban"),
      plugin("broken", { error: "build failed" }),
      plugin("off", { disabled: true }),
      { id: "no-manifest", revision: "1", error: "plugin.json is missing" },
    ]);
    expect([...tools.keys()]).toEqual(["kanban__add_card", "broken__add_card"]);
    expect(tools.get("kanban__add_card")?.[0]?.pluginId).toBe("kanban");
  });

  it("gives a draft's tool to its own thread and the kept plugin's to every other", () => {
    const draft = plugin("kanban", {
      id: "kanban@thread-1",
      draftThreadId: ThreadId.make("thread-1"),
    });
    const tools = activeAgentTools([plugin("kanban"), draft]);
    const entries = tools.get("kanban__add_card");
    expect(entryForThread(entries, "thread-1")?.pluginId).toBe("kanban@thread-1");
    expect(entryForThread(entries, "thread-2")?.pluginId).toBe("kanban");
    const onlyDraft = activeAgentTools([draft]).get("kanban__add_card");
    expect(entryForThread(onlyDraft, "thread-2")).toBeUndefined();
  });

  it("hides a plugin's tools from threads of a project it is turned off in", () => {
    const off = ProjectId.make("project-off");
    const entries = activeAgentTools([plugin("kanban", { disabledIn: [off] })]).get(
      "kanban__add_card",
    );
    expect(entryForCaller(entries, { threadId: "t", projectId: off })).toBeUndefined();
    expect(
      entryForCaller(entries, { threadId: "t", projectId: ProjectId.make("project-on") })?.pluginId,
    ).toBe("kanban");
  });
});

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "plugin-agent-tools-test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "plugin-agent-tools-test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const threadScope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment-plugin-tools"),
  requestNamespace: "provider-session:thread-1",
  thread: {
    threadId: ThreadId.make("thread-1"),
    providerSessionId: "provider-session:thread-1",
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
  },
  client: undefined,
  capabilities: new Set(),
  issuedAt: 1,
};

describe("PluginAgentTools layer", () => {
  it.live("follows the plugin list and calls the plugin's handler", () =>
    Effect.gen(function* () {
      const updates = yield* Queue.unbounded<ReadonlyArray<PluginInfo>>();
      const calls: Array<unknown> = [];
      const host = Layer.mock(PluginHost.PluginHost)({
        changes: Stream.fromQueue(updates),
        callAgentTool: (input) => {
          calls.push(input);
          return Effect.succeed({ ok: true });
        },
      });
      const context = yield* Layer.build(
        McpHttpServer.layerPluginAgentTools.pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          Layer.provide(host),
        ),
      );
      const server = yield* McpServer.McpServer.pipe(Effect.provide(context));
      const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
      const call = (scope: McpInvocationContext.McpInvocationScope) =>
        server
          .callTool({ name: "kanban__add_card", arguments: { title: "x" } })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
            Effect.provideService(McpSchema.McpServerClient, mcpClient),
          );
      const textOf = (result: McpSchema.CallToolResult) =>
        result.content[0]?.type === "text" ? result.content[0].text : undefined;

      yield* Queue.offer(updates, [plugin("kanban")]);
      yield* settle;
      expect(server.tools.map(({ tool }) => tool.name)).toContain("kanban__add_card");
      const result = yield* call(threadScope);
      expect(textOf(result)).toBe('{"ok":true}');
      expect(calls).toEqual([
        { pluginId: "kanban", tool: "add_card", input: { title: "x" }, threadId: "thread-1" },
      ]);

      // Hidden from outside clients and from the list once the plugin is off: calls find no tool.
      const outside = yield* call({ ...threadScope, thread: undefined }).pipe(Effect.flip);
      expect(outside.message).toContain("not found");

      yield* Queue.offer(updates, [plugin("kanban", { disabled: true })]);
      yield* settle;
      const removed = yield* call(threadScope).pipe(Effect.flip);
      expect(removed.message).toContain("not found");
      expect(calls).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
