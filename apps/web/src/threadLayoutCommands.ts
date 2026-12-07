import {
  assignGridThread,
  GRID_PART_IDS,
  hideGridPart,
  type GridPartId,
  type ThreadGridState,
} from "./threadGrid.logic";
import type { ThreadRouteTarget } from "./threadRoutes";

export type ThreadLayoutCommand =
  | { method: "thread.open"; part?: string | undefined; target: ThreadRouteTarget }
  | { method: "part.focus" | "part.show" | "part.hide"; part: string };
export type ThreadLayoutCommandResult =
  | { ok: true; part: string; state: ThreadGridState; target: ThreadRouteTarget | null }
  | { ok: false; reason: "missing-part" | "hidden-part" | "no-visible-chat" | "classic-part" };

export function resolveThreadLayoutCommand(
  state: ThreadGridState,
  command: ThreadLayoutCommand,
): ThreadLayoutCommandResult {
  const requested = command.part ?? "focused";
  if (state.mode === "classic") {
    if (requested !== "main" && requested !== "focused")
      return { ok: false, reason: "missing-part" };
    if (command.method === "part.hide") return { ok: false, reason: "classic-part" };
    return {
      ok: true,
      part: "main",
      state,
      target: command.method === "thread.open" ? command.target : null,
    };
  }
  const id = requested === "focused" ? state.focusedPartId : requested;
  if (id === null) return { ok: false, reason: "no-visible-chat" };
  if (!GRID_PART_IDS.includes(id as GridPartId)) return { ok: false, reason: "missing-part" };
  const part = id as GridPartId;
  if (command.method === "part.show") {
    const next = {
      ...state,
      hidden: state.hidden.filter((hidden) => hidden !== part),
      focusedPartId: state.focusedPartId ?? part,
    };
    return {
      ok: true,
      part,
      state: next,
      target: next.focusedPartId ? next.assignments[next.focusedPartId] : null,
    };
  }
  if (state.hidden.includes(part)) return { ok: false, reason: "hidden-part" };
  const next =
    command.method === "thread.open"
      ? assignGridThread(state, command.target, part)
      : command.method === "part.hide"
        ? hideGridPart(state, part)
        : { ...state, focusedPartId: part };
  return {
    ok: true,
    part: command.method === "thread.open" ? (next.focusedPartId ?? part) : part,
    state: next,
    target: next.focusedPartId ? next.assignments[next.focusedPartId] : null,
  };
}
