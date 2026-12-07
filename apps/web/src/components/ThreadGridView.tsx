import { useEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { ComposerHandleContext, useComposerHandleContext } from "../composerHandleContext";
import { useVisibleThreadShells, useAllEnvironmentShellsBootstrapped } from "../state/entities";
import { useEnvironments } from "../state/environments";
import { useUiStateStore } from "../uiStateStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { dispatchCommandPalette } from "../commandPaletteStore";
import { buildThreadRouteParams, type ThreadRouteTarget } from "../threadRoutes";
import {
  assignGridThread,
  GRID_PART_IDS,
  gridTargetKey,
  hideGridPart,
  INITIAL_THREAD_GRID,
  seedThreadGrid,
  type GridPartId,
} from "../threadGrid.logic";
import {
  readThreadGrid,
  setThreadLayout,
  updateThreadGrid,
  useThreadGrid,
} from "../threadGridStore";
import { ThreadRouteView } from "./ThreadRouteView";
import { Button } from "./ui/button";
import { cn } from "../lib/utils";

export function ThreadGridView({
  target,
  background,
}: {
  target: ThreadRouteTarget | null;
  background: boolean;
}) {
  const [state] = useThreadGrid();
  const gt = useGT();
  const navigate = useNavigate();
  const shellComposer = useComposerHandleContext();
  const shells = useVisibleThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const { environments } = useEnvironments();
  const scopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const { handleNewThread, defaultProjectRef } = useHandleNewThread();
  const observedRoute = useRef<string | null | undefined>(undefined);
  const keyboardTraversal = useRef(false);
  const routeKey = gridTargetKey(target);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- distinguishes intentional keyboard traversal from editors restoring DOM focus while panes remount
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      keyboardTraversal.current = event.key === "Tab" || event.key === "F6";
    };
    const onPointerDown = () => {
      keyboardTraversal.current = false;
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- assigns router selections to the sticky focused pane and seeds from the filtered live shell only once
  useEffect(() => {
    if (background) return;
    if (!state.initialized && !bootstrapped) return;
    const reachable = new Set(
      environments.filter((env) => env.serverConfig !== null).map((env) => env.environmentId),
    );
    const candidates = shells
      .filter(
        (thread) =>
          thread.archivedAt === null &&
          thread.deletedAt === null &&
          reachable.has(thread.environmentId) &&
          (scopeKeys.length === 0 ||
            scopeKeys.includes(`${thread.environmentId}:${thread.projectId}`)),
      )
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((thread): ThreadRouteTarget => ({
        kind: "server",
        threadRef: scopeThreadRef(thread.environmentId, thread.id),
      }));
    updateThreadGrid((current) => {
      const seeded = seedThreadGrid(current, target, candidates);
      return observedRoute.current !== routeKey && target
        ? assignGridThread(seeded, target)
        : seeded;
    });
    const seeded = readThreadGrid();
    const initialTarget =
      seeded.focusedPartId === null ? null : seeded.assignments[seeded.focusedPartId];
    if (!state.initialized && target === null && initialTarget?.kind === "server") {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(initialTarget.threadRef),
        replace: true,
      });
    }
    observedRoute.current = routeKey;
  }, [
    target,
    routeKey,
    background,
    bootstrapped,
    environments,
    shells,
    scopeKeys,
    state.initialized,
    navigate,
  ]);

  const navigateTo = (next: ThreadRouteTarget | null) => {
    if (background) return;
    if (next?.kind === "server")
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(next.threadRef),
        replace: true,
      });
    else if (next?.kind === "draft")
      void navigate({ to: "/draft/$draftId", params: { draftId: next.draftId }, replace: true });
    else void navigate({ to: "/", replace: true });
  };
  const focus = (id: GridPartId) => {
    if (state.focusedPartId === id || background) return;
    updateThreadGrid((current) => ({ ...current, focusedPartId: id }));
    navigateTo(state.assignments[id]);
  };
  const updateTarget = (id: GridPartId, next: ThreadRouteTarget | null) => {
    updateThreadGrid((current) => {
      if (gridTargetKey(current.assignments[id]) === gridTargetKey(next)) return current;
      return { ...current, assignments: { ...current.assignments, [id]: next } };
    });
    if (state.focusedPartId === id && gridTargetKey(next) !== routeKey) navigateTo(next);
  };
  const visible = GRID_PART_IDS.filter((id) => !state.hidden.includes(id));
  return (
    <div
      className="flex h-dvh min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      inert={background}
      data-thread-grid
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2">
        <span className="mr-auto text-xs font-medium">
          <T>Four-thread grid</T>
        </span>
        {state.hidden.length > 0 ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              updateThreadGrid((current) => ({
                ...current,
                hidden: [],
                focusedPartId: current.focusedPartId ?? "t1",
              }))
            }
          >
            <T>Show all panes</T>
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="ghost"
          onClick={() => updateThreadGrid(() => ({ ...INITIAL_THREAD_GRID, mode: "grid" }))}
        >
          <T>Reset grid</T>
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setThreadLayout("classic")}>
          <T>Classic layout</T>
        </Button>
      </div>
      <div
        className={cn(
          "grid min-h-0 flex-1 gap-px overflow-auto bg-border",
          visible.length > 1
            ? "grid-cols-1 auto-rows-[minmax(24rem,1fr)] md:grid-cols-2 md:auto-rows-fr md:grid-rows-2"
            : "grid-cols-1 grid-rows-1",
        )}
      >
        {visible.map((id) => {
          const assigned = state.assignments[id];
          const focused = state.focusedPartId === id;
          return (
            <section
              key={id}
              data-grid-part={id}
              data-grid-focused={focused}
              aria-label={gt`Chat pane ${{ number: GRID_PART_IDS.indexOf(id) + 1 }}`}
              tabIndex={-1}
              onPointerDownCapture={() => focus(id)}
              onFocusCapture={(event) => {
                if (keyboardTraversal.current) {
                  keyboardTraversal.current = false;
                  focus(id);
                  return;
                }
                const selected = readThreadGrid().focusedPartId;
                if (selected === null || selected === id) return;
                const currentPane = event.currentTarget.parentElement?.querySelector<HTMLElement>(
                  `[data-grid-part="${selected}"]`,
                );
                currentPane?.focus({ preventScroll: true });
              }}
              className={cn(
                "relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-background",
                focused && "ring-2 ring-inset ring-primary",
              )}
            >
              <div className="flex h-7 shrink-0 items-center justify-between border-b px-2">
                <span className="text-xs text-muted-foreground">{gt`Pane ${{ number: GRID_PART_IDS.indexOf(id) + 1 }}`}</span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Hide pane ${{ number: GRID_PART_IDS.indexOf(id) + 1 }}`}
                  onClick={() => {
                    const next = hideGridPart(readThreadGrid(), id);
                    updateThreadGrid(() => next);
                    navigateTo(next.focusedPartId ? next.assignments[next.focusedPartId] : null);
                  }}
                >
                  <XIcon />
                </Button>
              </div>
              {assigned ? (
                <ComposerHandleContext value={focused ? shellComposer : null}>
                  <ThreadRouteView
                    target={assigned}
                    background={background}
                    gridPane={{ id, focused, onTargetChange: (next) => updateTarget(id, next) }}
                  />
                </ComposerHandleContext>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-4">
                  <p className="text-sm text-muted-foreground">
                    <T>Choose a thread for this pane.</T>
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        focus(id);
                        dispatchCommandPalette({ _tag: "OpenSearch", query: "" });
                      }}
                    >
                      <T>Choose thread</T>
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        focus(id);
                        if (defaultProjectRef) void handleNewThread(defaultProjectRef);
                        else dispatchCommandPalette({ _tag: "OpenNewThreadIn" });
                      }}
                    >
                      <T>New thread</T>
                    </Button>
                  </div>
                </div>
              )}
            </section>
          );
        })}
        {visible.length === 0 ? (
          <div className="flex items-center justify-center bg-background p-6">
            <T>All chat panes are hidden. Show all panes or return to Classic layout.</T>
          </div>
        ) : null}
      </div>
    </div>
  );
}
