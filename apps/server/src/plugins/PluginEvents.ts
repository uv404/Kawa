import type { ApplicationStoredEvent } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as PluginHost from "./PluginHost.ts";

/** What plugin server code receives through `api.on(name, handler)`. */
export type PluginEvent =
  | { readonly name: "thread.created"; readonly payload: { threadId: string; projectId: string } }
  | { readonly name: "thread.deleted"; readonly payload: { threadId: string } }
  | {
      readonly name: "turn.finished";
      readonly payload: { threadId: string; runId: string; status: string };
    };

const FINISHED_RUN_STATUSES = new Set(["completed", "interrupted", "failed", "cancelled"]);

/** The plugin event a stored application event is, if any. Runs update again after they end. */
export const pluginEventOf = (stored: ApplicationStoredEvent): PluginEvent | undefined => {
  if (!("event" in stored)) return undefined;
  const { event } = stored;
  switch (event.type) {
    case "thread.created":
      return {
        name: "thread.created",
        payload: { threadId: event.threadId, projectId: event.payload.projectId },
      };
    case "thread.deleted":
      return { name: "thread.deleted", payload: { threadId: event.threadId } };
    case "run.updated":
      return FINISHED_RUN_STATUSES.has(event.payload.status)
        ? {
            name: "turn.finished",
            payload: {
              threadId: event.threadId,
              runId: event.payload.id,
              status: event.payload.status,
            },
          }
        : undefined;
    default:
      return undefined;
  }
};

// Enough to drop the repeat updates a run gets right after it ends.
const RECENT_RUNS = 500;

/** Follows live application events and notifies plugin server code; never waits on a plugin. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* PluginHost.PluginHost;
    const events = yield* OrchestrationEventStore.OrchestrationEventStore;
    const finishedRuns = new Set<string>();
    // Loads every manifest, so plugins that declare events are known before the first one.
    yield* host.list().pipe(Effect.ignore, Effect.forkScoped);
    const latest = yield* events.latestApplicationSequence;
    yield* events.streamApplicationEvents({ afterSequence: latest }).pipe(
      Stream.runForEach((stored) => {
        const event = pluginEventOf(stored);
        if (event === undefined) return Effect.void;
        if (event.name === "turn.finished") {
          if (finishedRuns.has(event.payload.runId)) return Effect.void;
          finishedRuns.add(event.payload.runId);
          if (finishedRuns.size > RECENT_RUNS) {
            finishedRuns.delete(finishedRuns.values().next().value ?? "");
          }
        }
        // Forked: starting a plugin's server code for the event must not hold up the next one.
        return host.emit(event.name, event.payload).pipe(Effect.forkScoped, Effect.asVoid);
      }),
      Effect.catch((error) => Effect.logWarning("plugin events stopped", error)),
      Effect.forkScoped,
    );
  }),
);
