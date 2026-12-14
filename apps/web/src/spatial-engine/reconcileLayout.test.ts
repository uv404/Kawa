import { createWorkspaceScene, serializeWorkspaceLayout } from "@riteofstring/onirigiri";
import { describe, expect, it } from "vite-plus/test";

import { reconcilePaneLayout, repairLegacyRowSlots } from "./reconcileLayout";

function layout(ids: string[]) {
  const { scene, cursor } = createWorkspaceScene({
    id: "kawa-spatial",
    panes: ids.map((paneId) => ({ paneId, title: paneId, surfaceKind: "thread" })),
  });
  return serializeWorkspaceLayout(scene, cursor);
}

describe("reconcilePaneLayout", () => {
  it("preserves existing positions while adding and removing panes", () => {
    const saved = layout(["one", "two", "three"]);
    const before = saved.columns.find((column) =>
      column.cells.some((cell) => cell.paneId === "two"),
    )!;
    before.planeIndex = 2;
    const result = reconcilePaneLayout(layout(["two", "three", "four"]), saved, "two");
    const after = result.columns.find((column) =>
      column.cells.some((cell) => cell.paneId === "two"),
    )!;
    expect(after.planeIndex).toBe(2);
    expect(result.panes.map((pane) => pane.paneId)).toEqual(["two", "three", "four"]);
    expect(
      result.columns.flatMap((column) => column.cells.map((cell) => cell.paneId)),
    ).not.toContain("one");
    expect(result.cursor.row).toBe(2);
  });
});

it("aligns legacy rows and preserves custom column positions", () => {
  const legacy = layout(["one", "two", "three", "four"]);
  legacy.columns[2]!.planeIndex = 1;
  legacy.columns[3]!.planeIndex = 1;
  legacy.cursor = { column: 3, row: 1, split: 0 };

  const repaired = repairLegacyRowSlots(legacy);
  expect(repaired.columns.map((column) => column.slotIndex)).toEqual([0, 1, 0, 1]);
  expect(repaired.cursor).toEqual({ column: 1, row: 1, split: 0 });
  expect(repairLegacyRowSlots(repaired)).toBe(repaired);

  legacy.columns[3]!.slotIndex = 5;
  expect(repairLegacyRowSlots(legacy)).toBe(legacy);
});
