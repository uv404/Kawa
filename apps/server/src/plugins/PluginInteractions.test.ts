import { ThreadId, type PluginManifest } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as PluginHost from "./PluginHost.ts";
import * as PluginInteractions from "./PluginInteractions.ts";

const threadId = ThreadId.make("thread-1");
const manifest: PluginManifest = {
  id: "ask",
  name: "Ask",
  description: "",
  version: "1.0.0",
  views: [
    { id: "ask-form", title: "Ask", icon: "form", entry: "views/Ask.tsx", placements: ["chat"] },
  ],
  pendingInteractions: [{ renderer: "ask", view: "ask-form" }],
};

const providers = new Map<string, PluginHost.PluginApiHandler>();
const layer = PluginInteractions.layer.pipe(
  Layer.provide(
    Layer.mock(PluginHost.PluginHost)({
      provideApi: (namespace, handler) => Effect.sync(() => void providers.set(namespace, handler)),
    }),
  ),
);

/** What plugin server code's `api.ui.requestInput(args)` runs. */
const requestInput = (args: Record<string, unknown>) =>
  providers.get("ui")!(
    "requestInput",
    { threadId, rendererId: "ask", title: "Pick", ...args },
    manifest,
    "ask",
  );

const firstPending = Effect.gen(function* () {
  const service = yield* PluginInteractions.PluginInteractions;
  const shown = yield* service.forThread({ threadId }).pipe(
    Stream.filter((list) => list.length > 0),
    Stream.runHead,
  );
  return Option.getOrThrow(shown)[0]!;
});

const pendingCount = Effect.gen(function* () {
  const service = yield* PluginInteractions.PluginInteractions;
  const list = yield* service.forThread({ threadId }).pipe(Stream.runHead);
  return Option.getOrThrow(list).length;
});

describe("PluginInteractions", () => {
  it.effect("returns the submitted value and stops showing the form", () =>
    Effect.gen(function* () {
      const service = yield* PluginInteractions.PluginInteractions;
      const waiting = yield* Effect.forkChild(requestInput({ payload: { options: ["a", "b"] } }));
      const interaction = yield* firstPending;
      expect(interaction).toMatchObject({ pluginId: "ask", rendererId: "ask", title: "Pick" });
      expect(interaction.payload).toEqual({ options: ["a", "b"] });
      yield* service.respond({ id: interaction.id, action: "submit", value: "b" });
      expect(yield* Fiber.join(waiting)).toEqual({ status: "submitted", value: "b" });
      expect(yield* pendingCount).toBe(0);
      const late = yield* service
        .respond({ id: interaction.id, action: "cancel" })
        .pipe(Effect.flip);
      expect(late.reason).toBe("not-found");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("returns cancelled and timedOut", () =>
    Effect.gen(function* () {
      const service = yield* PluginInteractions.PluginInteractions;
      const cancelled = yield* Effect.forkChild(requestInput({}));
      yield* service.respond({ id: (yield* firstPending).id, action: "cancel" });
      expect(yield* Fiber.join(cancelled)).toEqual({ status: "cancelled" });

      const expiring = yield* Effect.forkChild(requestInput({ timeoutMs: 5_000 }));
      yield* firstPending;
      yield* TestClock.adjust("5 seconds");
      expect(yield* Fiber.join(expiring)).toEqual({ status: "timedOut" });
      expect(yield* pendingCount).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("drops the form when the plugin stops waiting", () =>
    Effect.gen(function* () {
      const waiting = yield* Effect.forkChild(requestInput({}));
      yield* firstPending;
      yield* Fiber.interrupt(waiting);
      expect(yield* pendingCount).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a renderer the manifest does not declare", () =>
    Effect.gen(function* () {
      const error = yield* requestInput({ rendererId: "other" }).pipe(Effect.flip, Effect.orDie);
      expect(error).toContain('"pendingInteractions"');
    }).pipe(Effect.provide(layer)),
  );
});
