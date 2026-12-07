import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadRouteTarget } from "./threadRoutes";

export const GRID_PART_IDS = ["t1", "t2", "t3", "t4"] as const;
export type GridPartId = (typeof GRID_PART_IDS)[number];
export interface ThreadGridState {
  mode: "classic" | "grid";
  initialized: boolean;
  focusedPartId: GridPartId | null;
  assignments: Record<GridPartId, ThreadRouteTarget | null>;
  hidden: readonly GridPartId[];
}

export const INITIAL_THREAD_GRID: ThreadGridState = {
  mode: "classic",
  initialized: false,
  focusedPartId: "t1",
  assignments: { t1: null, t2: null, t3: null, t4: null },
  hidden: [],
};

export function gridTargetKey(target: ThreadRouteTarget | null): string | null {
  if (target === null) return null;
  return target.kind === "draft" ? `draft:${target.draftId}` : scopedThreadKey(target.threadRef);
}

export function assignGridThread(
  state: ThreadGridState,
  target: ThreadRouteTarget,
  requestedPart = state.focusedPartId,
): ThreadGridState {
  if (requestedPart === null || state.hidden.includes(requestedPart)) return state;
  const key = gridTargetKey(target);
  const existing = GRID_PART_IDS.find((id) => gridTargetKey(state.assignments[id]) === key);
  if (existing && !state.hidden.includes(existing)) {
    return { ...state, focusedPartId: existing };
  }
  return {
    ...state,
    focusedPartId: requestedPart,
    assignments: {
      ...state.assignments,
      ...(existing ? { [existing]: null } : {}),
      [requestedPart]: target,
    },
  };
}

export function hideGridPart(state: ThreadGridState, partId: GridPartId): ThreadGridState {
  const hidden = [...new Set([...state.hidden, partId])];
  const visible = GRID_PART_IDS.filter((id) => !hidden.includes(id));
  return {
    ...state,
    hidden,
    focusedPartId:
      state.focusedPartId !== partId
        ? state.focusedPartId
        : (visible.find((id) => state.assignments[id] !== null) ?? visible[0] ?? null),
  };
}

export function seedThreadGrid(
  state: ThreadGridState,
  current: ThreadRouteTarget | null,
  recent: readonly ThreadRouteTarget[],
): ThreadGridState {
  if (state.initialized) return state;
  const assignments = { ...state.assignments };
  const used = new Set(Object.values(assignments).map(gridTargetKey));
  const candidates = [current, ...recent].filter((target) => target !== null);
  for (const id of GRID_PART_IDS) {
    if (assignments[id] !== null) continue;
    const target = candidates.find((candidate) => !used.has(gridTargetKey(candidate)));
    if (!target) break;
    assignments[id] = target;
    used.add(gridTargetKey(target));
  }
  return { ...state, assignments, initialized: true };
}
