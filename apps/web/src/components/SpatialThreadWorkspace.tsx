import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { ComposerHandleContext } from "../composerHandleContext";
import { useComposerDraftStore, type DraftId } from "../composerDraftStore";
import { useVisibleThreadShells } from "../state/entities";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { dispatchCommandPalette } from "../commandPaletteStore";
import { buildThreadRouteParams, type ThreadRouteTarget } from "../threadRoutes";
import { SpatialEngine } from "../spatial-engine/SpatialEngine";
import { usePaneComposerHandle } from "../spatial-engine/usePaneComposerHandle";
import { usePaneComposerNavigation } from "../spatial-engine/usePaneComposerNavigation";
import { ThreadRouteView } from "./ThreadRouteView";

type Pane = { id: string; target: ThreadRouteTarget; insertRightOf?: string };
const STORAGE_KEY = "kawa.spatial.thread-panes.v1";

function targetKey(target: ThreadRouteTarget | null) {
  return target === null
    ? null
    : target.kind === "draft"
      ? `draft:${target.draftId}`
      : `thread:${scopedThreadKey(target.threadRef)}`;
}

function readPanes(): Pane[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(data)) return [];
    return data.flatMap((item: unknown): Pane[] => {
      if (
        !item ||
        typeof item !== "object" ||
        !("id" in item) ||
        typeof item.id !== "string" ||
        !("target" in item) ||
        !item.target ||
        typeof item.target !== "object"
      )
        return [];
      const target = item.target;
      if (
        "kind" in target &&
        target.kind === "draft" &&
        "draftId" in target &&
        typeof target.draftId === "string"
      )
        return [{ id: item.id, target: { kind: "draft", draftId: target.draftId as DraftId } }];
      if (
        "kind" in target &&
        target.kind === "server" &&
        "threadRef" in target &&
        target.threadRef &&
        typeof target.threadRef === "object" &&
        "environmentId" in target.threadRef &&
        typeof target.threadRef.environmentId === "string" &&
        "threadId" in target.threadRef &&
        typeof target.threadRef.threadId === "string"
      )
        return [
          {
            id: item.id,
            target: {
              kind: "server",
              threadRef: scopeThreadRef(
                target.threadRef.environmentId as EnvironmentId,
                target.threadRef.threadId as ThreadId,
              ),
            },
          },
        ];
      return [];
    });
  } catch {
    return [];
  }
}

export function SpatialThreadWorkspace({
  target,
  background,
  onExit,
}: {
  target: ThreadRouteTarget | null;
  background: boolean;
  onExit: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const shells = useVisibleThreadShells();
  const { handleNewThread, defaultProjectRef } = useHandleNewThread();
  const [panes, setPanes] = useState<Pane[]>(() => {
    const saved = readPanes();
    const key = targetKey(target);
    return target && !saved.some((pane) => targetKey(pane.target) === key)
      ? [...saved, { id: key!, target }]
      : saved;
  });
  const [activeId, setActiveId] = useState<string | null>(
    () => panes.find((pane) => targetKey(pane.target) === targetKey(target))?.id ?? null,
  );
  const observedRoute = useRef<string | null | undefined>(undefined);
  const routesRequestedByPane = useRef(new Set<string>());
  const routeKey = targetKey(target);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores pane assignments alongside the canvas layout across reloads
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(panes));
    } catch {
      /* Storage may be unavailable. */
    }
  }, [panes]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows selections made through the router and sidebar
  useEffect(() => {
    if (background || observedRoute.current === routeKey) return;
    observedRoute.current = routeKey;
    if (routeKey && routesRequestedByPane.current.delete(routeKey)) return;
    routesRequestedByPane.current.clear();
    if (!target) return;
    const existing = panes.find((pane) => targetKey(pane.target) === routeKey);
    if (existing) {
      // oxlint-disable-next-line react/set-state-in-effect -- router navigation updates the active pane
      setActiveId(existing.id);
      return;
    }
    const id = routeKey ?? "";
    setPanes((current) => [...current, { id, target }]);
    setActiveId(id);
  }, [background, panes, routeKey, target]);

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
  const focus = (id: string) => {
    const pane = panes.find((item) => item.id === id);
    if (!pane || background || id === activeId) return;
    setActiveId(id);
    const key = targetKey(pane.target);
    if (key && key !== routeKey) {
      routesRequestedByPane.current.add(key);
      navigateTo(pane.target);
    }
  };
  const close = (id: string) => {
    const next = panes.filter((pane) => pane.id !== id);
    setPanes(next);
    if (id === activeId) {
      setActiveId(next[0]?.id ?? null);
      navigateTo(next[0]?.target ?? null);
    }
  };
  const updateTarget = (id: string, next: ThreadRouteTarget | null) => {
    if (!next) {
      close(id);
      return;
    }
    const duplicate = panes.find(
      (pane) => pane.id !== id && targetKey(pane.target) === targetKey(next),
    );
    if (duplicate) {
      setPanes((current) => current.filter((pane) => pane.id !== id));
      if (id === activeId) {
        setActiveId(duplicate.id);
        navigateTo(duplicate.target);
      }
      return;
    }
    setPanes((current) =>
      current.map((pane) => (pane.id === id ? { ...pane, target: next } : pane)),
    );
    if (id === activeId && targetKey(next) !== routeKey) navigateTo(next);
  };
  const threadShellFor = (target: ThreadRouteTarget) => {
    if (target.kind !== "server") return undefined;
    const { environmentId, threadId } = target.threadRef;
    return shells.find((item) => item.environmentId === environmentId && item.id === threadId);
  };
  const projectFor = ({ target }: Pane) => {
    if (target.kind === "draft") {
      const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
      return draft ? scopeProjectRef(draft.environmentId, draft.projectId) : null;
    }
    const shell = threadShellFor(target);
    return shell ? scopeProjectRef(shell.environmentId, shell.projectId) : null;
  };
  const addPaneToRight = (anchorId: string) => {
    const anchor = panes.find((pane) => pane.id === anchorId);
    if (background || !anchor) return;
    const project = projectFor(anchor) ?? defaultProjectRef;
    if (!project) return;
    void handleNewThread(project, {
      onCreateSeparateDraft: (draftId) => {
        const target = { kind: "draft", draftId } as const;
        setPanes((current) => [
          ...current,
          { id: targetKey(target)!, target, insertRightOf: anchorId },
        ]);
      },
    });
  };
  const toSpatialPane = (pane: Pane) => {
    const project = projectFor(pane);
    const placement = pane.insertRightOf ? { insertRightOf: pane.insertRightOf } : {};
    const group = project ? { projectKey: `${project.environmentId}:${project.projectId}` } : {};
    const title =
      pane.target.kind === "draft"
        ? gt`New thread`
        : (threadShellFor(pane.target)?.title ?? gt`Thread`);
    return { id: pane.id, title, ...placement, ...group };
  };
  return (
    <div className="relative flex h-dvh min-h-0 min-w-0 flex-1 overflow-hidden" inert={background}>
      {panes.length > 0 ? (
        <SpatialEngine
          panes={panes.map(toSpatialPane)}
          background={background}
          activePaneId={activeId}
          onFocusPane={focus}
          onClosePane={close}
          onAddPane={addPaneToRight}
          onExit={onExit}
          onNewThread={() => {
            if (defaultProjectRef) void handleNewThread(defaultProjectRef);
            else dispatchCommandPalette({ _tag: "OpenNewThreadIn" });
          }}
          renderPane={(id, { focused }) => {
            const pane = panes.find((item) => item.id === id);
            return pane ? (
              <SpatialThreadPane
                pane={pane}
                focused={focused}
                background={background}
                onTargetChange={(next) => updateTarget(id, next)}
              />
            ) : null;
          }}
        />
      ) : null}
    </div>
  );
}

function SpatialThreadPane({
  pane,
  focused,
  background,
  onTargetChange,
}: {
  pane: Pane;
  focused: boolean;
  background: boolean;
  onTargetChange: (target: ThreadRouteTarget | null) => void;
}) {
  const active = focused && !background;
  const composerRef = usePaneComposerHandle(active);
  usePaneComposerNavigation(active, composerRef);
  return (
    <ComposerHandleContext value={composerRef}>
      <ThreadRouteView
        target={pane.target}
        background={background}
        spatialPane={{ id: pane.id, focused, onTargetChange }}
      />
    </ComposerHandleContext>
  );
}
