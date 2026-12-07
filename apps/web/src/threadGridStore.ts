import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { DraftId } from "./composerDraftStore";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";
import { INITIAL_THREAD_GRID, type ThreadGridState } from "./threadGrid.logic";

const PartId = Schema.Literals(["t1", "t2", "t3", "t4"]);
const Target = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("draft"), draftId: DraftId }),
    Schema.Struct({
      kind: Schema.Literal("server"),
      threadRef: Schema.Struct({ environmentId: EnvironmentId, threadId: ThreadId }),
    }),
  ]),
);
const State = Schema.Struct({
  mode: Schema.Literals(["classic", "grid"]),
  initialized: Schema.Boolean,
  focusedPartId: Schema.NullOr(PartId),
  assignments: Schema.Struct({ t1: Target, t2: Target, t3: Target, t4: Target }),
  hidden: Schema.Array(PartId),
});
const KEY = "t3code:four-thread-grid:v1";

export function useThreadGrid() {
  return useLocalStorage<ThreadGridState, typeof State.Encoded>(KEY, INITIAL_THREAD_GRID, State);
}

export function readThreadGrid() {
  return readLocalStorageValue<ThreadGridState, typeof State.Encoded>(
    KEY,
    INITIAL_THREAD_GRID,
    State,
  );
}

export function updateThreadGrid(update: (state: ThreadGridState) => ThreadGridState) {
  const current = readThreadGrid();
  const next = update(current);
  if (next === current) return;
  writeLocalStorageValue<ThreadGridState, typeof State.Encoded>(
    KEY,
    next,
    INITIAL_THREAD_GRID,
    State,
  );
}

export function setThreadLayout(mode: ThreadGridState["mode"]) {
  updateThreadGrid((state) => ({ ...state, mode }));
}
