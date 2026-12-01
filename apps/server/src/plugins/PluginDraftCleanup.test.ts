import { ThreadId, type PluginInfo } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PluginDraftCleanup from "./PluginDraftCleanup.ts";
import * as PluginHost from "./PluginHost.ts";

const draft = (threadId: string): PluginInfo => ({
  id: `kanban@${threadId}`,
  revision: "1",
  draftThreadId: ThreadId.make(threadId),
});

it.effect("removes drafts of threads deleted while the server was down", () =>
  Effect.gen(function* () {
    const removed: Array<string> = [];
    yield* PluginDraftCleanup.removeOrphanedDrafts.pipe(
      Effect.provideService(PluginHost.PluginHost, {
        list: () => Effect.succeed([{ id: "kept", revision: "1" }, draft("gone"), draft("alive")]),
        removeThreadDrafts: (threadId: string) => Effect.sync(() => void removed.push(threadId)),
      } as unknown as PluginHost.PluginHost["Service"]),
      Effect.provideService(Orchestrator.OrchestratorV2, {
        getThreadLinkMetadata: () => Effect.succeed({ alive: { title: "Alive" } }),
      } as unknown as Orchestrator.OrchestratorV2["Service"]),
    );
    expect(removed).toEqual(["gone"]);
  }),
);
