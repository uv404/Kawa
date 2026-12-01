import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PluginHost from "./PluginHost.ts";

const removeThreadDrafts = (host: PluginHost.PluginHost["Service"], threadId: string) =>
  host.removeThreadDrafts(threadId).pipe(
    Effect.tapError((error) =>
      Effect.logWarning("removing a deleted thread's drafts failed", { error }),
    ),
    Effect.ignore,
  );

/** Removes drafts of threads that no longer exist, e.g. deleted while the server was down. */
export const removeOrphanedDrafts = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const host = yield* PluginHost.PluginHost;
  const threadIds = [
    ...new Set((yield* host.list()).flatMap(({ draftThreadId }) => draftThreadId ?? [])),
  ];
  if (threadIds.length === 0) return;
  const existing = yield* orchestrator.getThreadLinkMetadata(threadIds);
  yield* Effect.forEach(
    threadIds.filter((threadId) => !Object.hasOwn(existing, threadId)),
    (threadId) => removeThreadDrafts(host, threadId),
    { discard: true },
  );
});

/** Deleting a thread deletes the drafts it owns; archiving keeps them. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const host = yield* PluginHost.PluginHost;
    yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter((event) => event.type === "thread.deleted"),
      Stream.runForEach((event) => removeThreadDrafts(host, event.threadId)),
      Effect.tapError((error) => Effect.logWarning("plugin draft cleanup stopped", { error })),
      Effect.ignore,
      Effect.forkScoped,
    );
    yield* removeOrphanedDrafts.pipe(
      Effect.tapError((error) =>
        Effect.logWarning("removing drafts of deleted threads failed", { error }),
      ),
      Effect.ignore,
      Effect.forkScoped,
    );
  }),
);
