import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PluginHost from "./PluginHost.ts";

/**
 * Deleting a thread deletes the drafts it owns; archiving keeps them.
 * shortcut: drafts of threads deleted while the server was down stay until "Remove old drafts" (#49 follow-up).
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const host = yield* PluginHost.PluginHost;
    yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter((event) => event.type === "thread.deleted"),
      Stream.runForEach((event) =>
        host.removeThreadDrafts(event.threadId).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("removing a deleted thread's drafts failed", { error }),
          ),
          Effect.ignore,
        ),
      ),
      Effect.tapError((error) => Effect.logWarning("plugin draft cleanup stopped", { error })),
      Effect.ignore,
      Effect.forkScoped,
    );
  }),
);
