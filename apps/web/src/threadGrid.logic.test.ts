import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  assignGridThread,
  hideGridPart,
  INITIAL_THREAD_GRID,
  seedThreadGrid,
} from "./threadGrid.logic";
import { resolveThreadLayoutCommand } from "./threadLayoutCommands";
import type { ThreadRouteTarget } from "./threadRoutes";

const thread = (environment: string, id: string): ThreadRouteTarget => ({
  kind: "server",
  threadRef: { environmentId: EnvironmentId.make(environment), threadId: ThreadId.make(id) },
});

describe("four-thread ownership", () => {
  it("replaces only the focused pane and focuses an already visible thread", () => {
    const a = thread("local", "a");
    const b = thread("local", "b");
    const c = thread("remote", "a");
    const seeded = seedThreadGrid(INITIAL_THREAD_GRID, a, [b, c]);
    const selected = assignGridThread({ ...seeded, focusedPartId: "t2" }, c);
    expect(selected.focusedPartId).toBe("t3");
    expect(selected.assignments).toEqual(seeded.assignments);
    const openedRemote = resolveThreadLayoutCommand(
      { ...seeded, mode: "grid" },
      { method: "thread.open", target: c, part: "t2" },
    );
    expect(openedRemote.ok && openedRemote.part).toBe("t3");
    expect(openedRemote.ok && openedRemote.state.assignments.t1).toEqual(a);
    const replaced = assignGridThread({ ...seeded, focusedPartId: "t2" }, thread("local", "new"));
    expect(replaced.assignments.t1).toEqual(a);
    expect(replaced.assignments.t3).toEqual(c);
    expect(replaced.assignments.t2).toEqual(thread("local", "new"));
    expect(seedThreadGrid(replaced, b, [b])).toBe(replaced);
  });

  it("moves hidden assignments without duplicates and retains hidden threads", () => {
    const a = thread("local", "a");
    const b = thread("local", "b");
    const seeded = seedThreadGrid({ ...INITIAL_THREAD_GRID, mode: "grid" }, a, [b]);
    const hidden = hideGridPart(seeded, "t1");
    expect(hidden.assignments.t1).toEqual(a);
    expect(hidden.focusedPartId).toBe("t2");
    const moved = assignGridThread(hidden, a);
    expect(moved.assignments.t1).toBeNull();
    expect(moved.assignments.t2).toEqual(a);
    const none = ["t2", "t3", "t4"].reduce(
      (state, id) => hideGridPart(state, id as "t2" | "t3" | "t4"),
      moved,
    );
    expect(none.focusedPartId).toBeNull();
    expect(assignGridThread(none, b)).toBe(none);
    const restored = resolveThreadLayoutCommand(none, { method: "part.show", part: "t2" });
    expect(restored.ok && restored.state.focusedPartId).toBe("t2");
    expect(restored.ok && restored.state.assignments.t2).toEqual(a);
    expect(resolveThreadLayoutCommand(none, { method: "thread.open", target: b })).toEqual({
      ok: false,
      reason: "no-visible-chat",
    });
    expect(resolveThreadLayoutCommand(hidden, { method: "part.focus", part: "t1" })).toEqual({
      ok: false,
      reason: "hidden-part",
    });
    expect(resolveThreadLayoutCommand(hidden, { method: "part.focus", part: "missing" })).toEqual({
      ok: false,
      reason: "missing-part",
    });
  });
});
