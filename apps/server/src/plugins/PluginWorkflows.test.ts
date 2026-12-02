import { type PluginInfo, type PluginManifest } from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as WorkflowRuntime from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as PluginHost from "./PluginHost.ts";
import * as PluginWorkflows from "./PluginWorkflows.ts";

const manifest: PluginManifest = {
  id: "demo",
  name: "Demo",
  description: "",
  version: "1.0.0",
  workflows: ["workflows/review.ts"],
};
const plugin = (overrides: Partial<PluginInfo> & { id: string }): PluginInfo => ({
  revision: "1",
  folder: `/plugins/${overrides.id}`,
  manifest: { ...manifest, id: overrides.id },
  viewPlacements: {},
  viewInputs: {},
  ...overrides,
});

const setup = (plugins: ReadonlyArray<PluginInfo>) => {
  const calls: Array<unknown> = [];
  const given: Array<ReadonlyArray<WorkflowRuntime.PluginWorkflowFile>> = [];
  const registered: { api?: PluginHost.PluginApiHandler } = {};
  const layer = PluginWorkflows.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        Layer.mock(PluginHost.PluginHost)({
          changes: Stream.make(plugins),
          provideApi: (_namespace, handler) => Effect.sync(() => void (registered.api = handler)),
        }),
        Layer.succeed(WorkflowRuntime.PluginWorkflowFiles, {
          set: (files) => Effect.sync(() => void given.push(files)),
        }),
        Layer.mock(Workflows.Workflows)({
          start: (...input) =>
            Effect.sync(() => {
              calls.push(["start", ...input]);
              return { runId: "run-1" };
            }),
          signal: (...input) =>
            Effect.sync(() => {
              calls.push(["signal", ...input]);
              return "delivered" as const;
            }),
          get: (runId) =>
            Effect.succeed({
              run: { workflow: runId === "mine" ? "demo/review" : "other/review" },
            } as never),
        }),
      ),
    ),
  );
  const call = (op: string, args: unknown, pluginId = "demo") =>
    Effect.suspend(() => registered.api!(op, args, manifest, pluginId));
  return { layer, calls, given, call };
};

/** The text a call fails with. */
const refusal = (effect: Effect.Effect<unknown, string>) =>
  effect.pipe(Effect.match({ onSuccess: () => "succeeded", onFailure: (message) => message }));

describe("PluginWorkflows", () => {
  it.effect("hands the engine the workflow files of plugins that are on", () => {
    const { layer, given } = setup([
      plugin({ id: "demo" }),
      plugin({ id: "off", disabled: true }),
      plugin({ id: "safe", safeMode: true }),
      plugin({ id: "draft", draftThreadId: "thread-1" as never }),
      plugin({ id: "broken", manifest: undefined }),
    ]);
    return Effect.gen(function* () {
      yield* Effect.yieldNow;
      expect(given.map((files) => files.map((file) => file.pluginId))).toEqual([["demo"]]);
      expect(given[0]?.[0]?.file).toMatch(/demo[\\/]workflows[\\/]review\.ts$/);
    }).pipe(Effect.provide(layer));
  });

  it.effect("starts the plugin's own workflow by its short name, in a thread", () => {
    const { layer, calls, call } = setup([]);
    return Effect.gen(function* () {
      const started = yield* call("start", {
        name: "review",
        input: { pr: 4 },
        threadId: "thread-1",
        idempotencyKey: "k",
      });
      expect(started).toEqual({ runId: "run-1" });
      expect(calls).toEqual([
        ["start", "demo/review", { pr: 4 }, { idempotencyKey: "k", thread: "thread-1" }],
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("signals its own runs and channels, and no one else's", () => {
    const { layer, calls, call } = setup([]);
    return Effect.gen(function* () {
      yield* call("signal", { runId: "mine", wait: "go", value: "yes", id: "s1" });
      yield* call("signal", { name: "review", channel: "ping", value: 1, id: "s2" });
      expect(calls).toEqual([
        ["signal", { runId: "mine", wait: "go" }, "yes", { id: "s1" }],
        ["signal", { workflow: "demo/review", channel: "ping" }, 1, { id: "s2" }],
      ]);
      const theirs = yield* refusal(call("signal", { runId: "theirs", wait: "go" }));
      expect(theirs).toContain("not one of this plugin's");
      expect(calls).toHaveLength(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses a draft, bad arguments and an unknown call", () => {
    const { layer, call } = setup([]);
    return Effect.gen(function* () {
      expect(yield* refusal(call("start", { name: "review" }, "demo@thread-1"))).toContain(
        "keep the plugin first",
      );
      expect(yield* refusal(call("start", {}))).toContain("workflows.start");
      expect(yield* refusal(call("signal", { channel: "ping" }))).toContain("workflows.signal");
      expect(yield* refusal(call("stop", {}))).toContain('Unknown plugin API "workflows.stop"');
    }).pipe(Effect.provide(layer));
  });
});
