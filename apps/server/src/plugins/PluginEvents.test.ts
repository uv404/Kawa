import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ApplicationStoredEvent } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Connectors from "./Connectors.ts";
import * as PluginEvents from "./PluginEvents.ts";
import * as PluginHost from "./PluginHost.ts";
import * as PluginStorage from "./PluginStorage.ts";

// Only the fields the mapping reads; full events carry far more.
const stored = (event: object) =>
  ({ sequence: 1, commandId: null, event }) as unknown as ApplicationStoredEvent;

describe("pluginEventOf", () => {
  it("maps thread creation and deletion, and finished runs only", () => {
    expect(
      PluginEvents.pluginEventOf(
        stored({ type: "thread.created", threadId: "t1", payload: { projectId: "p1" } }),
      ),
    ).toEqual({ name: "thread.created", payload: { threadId: "t1", projectId: "p1" } });
    expect(
      PluginEvents.pluginEventOf(stored({ type: "thread.deleted", threadId: "t1", payload: {} })),
    ).toEqual({ name: "thread.deleted", payload: { threadId: "t1" } });
    expect(
      PluginEvents.pluginEventOf(
        stored({ type: "run.updated", threadId: "t1", payload: { id: "r1", status: "completed" } }),
      ),
    ).toEqual({
      name: "turn.finished",
      payload: { threadId: "t1", runId: "r1", status: "completed" },
    });
    expect(
      PluginEvents.pluginEventOf(
        stored({ type: "run.updated", threadId: "t1", payload: { id: "r1", status: "running" } }),
      ),
    ).toBeUndefined();
    expect(
      PluginEvents.pluginEventOf(stored({ type: "thread.pinned", threadId: "t1", payload: {} })),
    ).toBeUndefined();
  });
});

const layerTest = Layer.effect(
  PluginHost.PluginHost,
  PluginHost.make({ callTimeout: Duration.seconds(5) }),
).pipe(
  Layer.provideMerge(
    Connectors.layer.pipe(
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(FetchHttpClient.layer),
    ),
  ),
  Layer.provideMerge(PluginStorage.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-plugin-events-test-" })),
  Layer.provideMerge(ServerSettings.layerTest({})),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.live(
  "a fixture plugin receives turn.finished with the thread id; slow or failing handlers do not delay",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(pluginsDir, { recursive: true });
      yield* fs.copy(
        path.join(import.meta.dirname, "../../test/fixtures/plugins/events-demo"),
        path.join(pluginsDir, "events-demo"),
      );
      const host = yield* PluginHost.PluginHost;
      // Starts the server code, which subscribes.
      expect(yield* host.call({ pluginId: "events-demo", method: "finished" })).toEqual([]);

      const payload = { threadId: "thread-1", runId: "run-1", status: "completed" };
      yield* host.emit("turn.finished", payload);
      yield* host.emit("thread.deleted", { threadId: "thread-1" });

      // Messages to a worker arrive in order, so the event is handled before this call.
      expect(yield* host.call({ pluginId: "events-demo", method: "finished" })).toEqual([payload]);
    }).pipe(Effect.provide(layerTest)),
);

it.live("server code that declares an event is started to receive it when nothing of it runs", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { pluginsDir } = yield* ServerConfig.ServerConfig;
    const folder = path.join(pluginsDir, "events-demo");
    yield* fs.makeDirectory(pluginsDir, { recursive: true });
    yield* fs.copy(
      path.join(import.meta.dirname, "../../test/fixtures/plugins/events-demo"),
      folder,
    );
    const manifest = JSON.parse(yield* fs.readFileString(path.join(folder, "plugin.json")));
    yield* fs.writeFileString(
      path.join(folder, "plugin.json"),
      JSON.stringify({ ...manifest, events: ["turn.finished"] }),
    );
    const host = yield* PluginHost.PluginHost;
    yield* host.list();

    const payload = { threadId: "thread-1", runId: "run-1", status: "completed" };
    yield* host.emit("turn.finished", payload);
    expect(yield* host.call({ pluginId: "events-demo", method: "finished" })).toEqual([payload]);
  }).pipe(Effect.provide(layerTest)),
);
