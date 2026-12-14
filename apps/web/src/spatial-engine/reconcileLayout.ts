import type { OnirigiriLayout, WorkspaceColumn } from "@riteofstring/onirigiri";

const slot = (column: WorkspaceColumn) => column.slotIndex ?? column.index;

export function repairLegacyRowSlots(layout: OnirigiriLayout): OnirigiriLayout {
  const firstSlotByRow = new Map<number, number>();
  for (const column of layout.columns) {
    // The old scene numbered each column across the whole workspace.
    if (slot(column) !== column.index) return layout;
    const first = firstSlotByRow.get(column.planeIndex);
    if (first === undefined || slot(column) < first) {
      firstSlotByRow.set(column.planeIndex, slot(column));
    }
  }
  if (firstSlotByRow.size < 2) return layout;

  return {
    ...layout,
    cursor: {
      ...layout.cursor,
      column: layout.cursor.column - (firstSlotByRow.get(layout.cursor.row) ?? 0),
    },
    columns: layout.columns.map((column) => ({
      ...column,
      slotIndex: slot(column) - (firstSlotByRow.get(column.planeIndex) ?? 0),
    })),
  };
}

export function reconcilePaneLayout(
  fresh: OnirigiriLayout,
  current: OnirigiriLayout,
  focusedPaneId?: string | null,
  insertRightOf?: ReadonlyMap<string, string>,
): OnirigiriLayout {
  const liveIds = new Set(fresh.panes.map((pane) => pane.paneId));
  const columns = current.columns
    .map((column) => ({
      ...column,
      cells: column.cells.filter((cell) => cell.paneId === null || liveIds.has(cell.paneId)),
    }))
    .filter((column) => column.cells.length > 0);
  const ownerByPane = new Map(
    columns.flatMap((column) => column.cells.map((cell) => [cell.paneId, column] as const)),
  );
  const columnIds = new Set(columns.map((column) => column.columnId));

  for (const source of fresh.columns) {
    const neighbors = fresh.columns
      .filter((column) => column.planeIndex === source.planeIndex)
      .toSorted((a, b) => slot(a) - slot(b));
    const at = neighbors.indexOf(source);
    const before = neighbors.slice(0, at).toReversed();
    const after = neighbors.slice(at + 1);
    for (const cell of source.cells) {
      if (cell.paneId === null || ownerByPane.has(cell.paneId)) continue;
      const previous = before
        .flatMap((column) => column.cells.toReversed())
        .map((item) => ownerByPane.get(item.paneId))
        .find(Boolean);
      const next = after
        .flatMap((column) => column.cells)
        .map((item) => ownerByPane.get(item.paneId))
        .find(Boolean);
      const requestedAnchorId = insertRightOf?.get(cell.paneId);
      const requestedAnchor = requestedAnchorId ? ownerByPane.get(requestedAnchorId) : undefined;
      const anchor = requestedAnchor ?? previous ?? next;
      let planeIndex = anchor?.planeIndex ?? source.planeIndex;
      if (!anchor && columns.some((column) => column.planeIndex === planeIndex)) {
        planeIndex = Math.max(...columns.map((column) => column.planeIndex)) + 1;
      }
      const slotIndex = anchor
        ? slot(anchor) + (requestedAnchor || previous ? 1 : 0)
        : slot(source);
      for (const column of columns) {
        if (column.planeIndex === planeIndex && slot(column) >= slotIndex) {
          column.slotIndex = slot(column) + 1;
        }
      }
      let columnId = `spatial:${cell.paneId}`;
      for (let suffix = 1; columnIds.has(columnId); suffix += 1)
        columnId = `spatial:${cell.paneId}:${suffix}`;
      columnIds.add(columnId);
      const reference = [anchor, ...columns].find(
        (column) =>
          column?.planeIndex === planeIndex &&
          column.cells.length === 1 &&
          column.cells[0]!.heightPx !== undefined,
      );
      const heightPx = cell.heightPx ?? reference?.cells[0]!.heightPx;
      const added = {
        ...source,
        columnId,
        cells: [heightPx === undefined ? { ...cell } : { ...cell, heightPx }],
        planeIndex,
        slotIndex,
      };
      columns.push(added);
      ownerByPane.set(cell.paneId, added);
    }
  }
  const ordered = columns.toSorted((a, b) => a.planeIndex - b.planeIndex || slot(a) - slot(b));
  const selectedId =
    focusedPaneId ??
    current.columns.find(
      (column) =>
        column.planeIndex === current.cursor.row && slot(column) === current.cursor.column,
    )?.cells[current.cursor.split]?.paneId;
  const owner = selectedId ? ownerByPane.get(selectedId) : undefined;
  return {
    ...fresh,
    columns: ordered.map((column, index) => ({ ...column, index })),
    panes: fresh.panes.map((pane) => ({
      ...pane,
      columnId: ownerByPane.get(pane.paneId)!.columnId,
    })),
    cursor: owner
      ? {
          column: slot(owner),
          row: owner.planeIndex,
          split: owner.cells.findIndex((cell) => cell.paneId === selectedId),
        }
      : current.cursor,
  };
}
