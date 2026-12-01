import {
  PLUGIN_MANIFEST_FILE_NAME,
  PluginError,
  ThreadId,
  type PluginInteraction,
  type PluginInteractionsInput,
  type PluginManifest,
  type PluginRespondInteractionInput,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as PluginHost from "./PluginHost.ts";

/** What `api.ui.requestInput` resolves with. */
export type PluginInteractionOutcome =
  | { readonly status: "submitted"; readonly value: unknown }
  | { readonly status: "cancelled" }
  | { readonly status: "timedOut" };

const encodeJsonPayload = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Json));
const RequestInputArgs = Schema.Struct({
  threadId: ThreadId,
  rendererId: Schema.String,
  title: Schema.String,
  payload: Schema.optional(Schema.Unknown),
  timeoutMs: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 60 * 60 * 1000 })),
  ),
});
const decodeRequestInputArgs = Schema.decodeUnknownEffect(RequestInputArgs);

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
// Every pending form is pushed to each client showing its thread.
const MAX_PAYLOAD_BYTES = 16 * 1024;

export class PluginInteractions extends Context.Service<
  PluginInteractions,
  {
    /**
     * Shows a form in the thread with the plugin's `pendingInteractions` view for `rendererId` and
     * waits for the user. Held on the server, so it survives client reconnects; it ends when the
     * plugin's worker does (a stopped turn), since nothing is left to receive the answer.
     */
    readonly requestInput: (
      pluginId: string,
      manifest: PluginManifest,
      args: unknown,
    ) => Effect.Effect<PluginInteractionOutcome, string>;
    /** The forms waiting in one thread: now, and again whenever one opens or ends. */
    readonly forThread: (
      input: PluginInteractionsInput,
    ) => Stream.Stream<ReadonlyArray<PluginInteraction>>;
    /** Submits or cancels a waiting form; fails with not-found once it has ended. */
    readonly respond: (input: PluginRespondInteractionInput) => Effect.Effect<void, PluginError>;
  }
>()("t3/plugins/PluginInteractions") {}

const make = Effect.fn("PluginInteractions.make")(function* () {
  const host = yield* PluginHost.PluginHost;
  const pending = new Map<
    string,
    {
      readonly interaction: PluginInteraction;
      readonly done: Deferred.Deferred<PluginInteractionOutcome>;
    }
  >();
  const current = yield* SubscriptionRef.make<ReadonlyArray<PluginInteraction>>([]);
  const publish = Effect.suspend(() =>
    SubscriptionRef.set(
      current,
      [...pending.values()].map((entry) => entry.interaction),
    ),
  );

  const requestInput = Effect.fn("PluginInteractions.requestInput")(function* (
    pluginId: string,
    manifest: PluginManifest,
    args: unknown,
  ) {
    const input = yield* decodeRequestInputArgs(args).pipe(
      Effect.mapError((error) => `ui.requestInput: ${error.message}`),
    );
    if (!manifest.pendingInteractions?.some((entry) => entry.renderer === input.rendererId)) {
      return yield* Effect.fail(
        `ui.requestInput: add { "renderer": "${input.rendererId}", "view": "<view id>" } to "pendingInteractions" in ${PLUGIN_MANIFEST_FILE_NAME} first`,
      );
    }
    // Structured clone accepts values that cannot be sent as JSON.
    const payload = input.payload ?? null;
    const json = yield* encodeJsonPayload(payload).pipe(
      Effect.mapError(() => "ui.requestInput: payload must be JSON"),
    );
    const payloadBytes = Buffer.byteLength(json);
    if (payloadBytes > MAX_PAYLOAD_BYTES) {
      return yield* Effect.fail(
        `ui.requestInput: payload is ${payloadBytes} bytes; keep it under ${MAX_PAYLOAD_BYTES} and load more from the view`,
      );
    }
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const interaction: PluginInteraction = {
      id: SecureRandom.uuidV4Unsafe(),
      pluginId,
      threadId: input.threadId,
      rendererId: input.rendererId,
      title: input.title,
      payload,
      expiresAt: (yield* Clock.currentTimeMillis) + timeoutMs,
    };
    const done = yield* Deferred.make<PluginInteractionOutcome>();
    pending.set(interaction.id, { interaction, done });
    return yield* publish.pipe(
      Effect.andThen(Deferred.await(done)),
      Effect.timeoutOrElse({
        duration: Duration.millis(timeoutMs),
        orElse: () => Effect.succeed({ status: "timedOut" } as const),
      }),
      Effect.ensuring(
        Effect.suspend(() => {
          pending.delete(interaction.id);
          return publish;
        }),
      ),
    );
  });

  const respond = Effect.fn("PluginInteractions.respond")(function* (
    input: PluginRespondInteractionInput,
  ) {
    const entry = pending.get(input.id);
    if (entry === undefined) {
      return yield* new PluginError({
        pluginId: "plugin",
        reason: "not-found",
        detail: "This form is no longer waiting for an answer.",
      });
    }
    const outcome: PluginInteractionOutcome =
      input.action === "submit"
        ? { status: "submitted", value: input.value }
        : { status: "cancelled" };
    yield* Deferred.succeed(entry.done, outcome);
  });

  const forThread = (input: PluginInteractionsInput) =>
    SubscriptionRef.changes(current).pipe(
      Stream.map((all) => all.filter((interaction) => interaction.threadId === input.threadId)),
      Stream.changesWith(
        (a, b) => a.length === b.length && a.every((interaction, i) => interaction === b[i]),
      ),
    );

  yield* host.provideApi("ui", (op, args, manifest, pluginId) =>
    op === "requestInput"
      ? requestInput(pluginId, manifest, args)
      : Effect.fail(`Unknown plugin API "ui.${op}"`),
  );

  return PluginInteractions.of({ requestInput, forThread, respond });
});

export const layer = Layer.effect(PluginInteractions, make());
