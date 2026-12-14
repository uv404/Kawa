import {
  assertOnirigiriLayout,
  createWorkspaceScene,
  defaultOnirigiriShortcuts,
  OnirigiriWorkspace,
  serializeWorkspaceLayout,
  type OnirigiriLayout,
  type OnirigiriShortcutBindings,
  type OnirigiriWorkspaceHandle,
} from "@riteofstring/onirigiri";
import "@riteofstring/onirigiri/styles.css";
import { useGT } from "gt-react";
import { PanelTopIcon, Plus } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import { ChatPaneControlsContext } from "~/components/chatPaneControls";
import { observeResize } from "~/lib/observeResize";
import { installComposerNavigation } from "./composerNavigation";
import { reconcilePaneLayout, repairLegacyRowSlots } from "./reconcileLayout";
import {
  MIN_COLUMN_WIDTH,
  overviewZoomChoices,
  panePicturesEnabled,
  useFocusAnchorPreference,
  useLayoutModePreference,
  useMinimapPlacement,
  useWorkspacePreferences,
  type WorkspaceLayoutMode,
  type WorkspacePreferences,
} from "./useWorkspacePreferences";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import {
  WorkspaceControlButton,
  WorkspaceTooltipButton,
  WorkspaceTooltips,
} from "./WorkspaceTooltips";
import "./workspaceToolbar.css";

export interface SpatialPane {
  id: string;
  title: string;
  projectKey?: string;
  insertRightOf?: string;
}

export interface SpatialEngineProps {
  panes: readonly SpatialPane[];
  activePaneId: string | null;
  background?: boolean;
  onFocusPane: (id: string) => void;
  onClosePane: (id: string) => void;
  onAddPane?: (id: string) => void;
  onExit: () => void;
  onNewThread: () => void;
  renderPane: (id: string, state: { focused: boolean; visible: boolean }) => ReactNode;
  storageKey?: string;
}

const WORKSPACE_ID = "kawa-spatial";
const NAVIGATION_ACTIONS = new Set([
  "focusDown",
  "focusFirstColumn",
  "focusLastColumn",
  "focusLeft",
  "focusRight",
  "focusUp",
  "movePaneDown",
  "movePaneLeft",
  "movePaneRight",
  "movePaneUp",
  "returnHome",
  "toggleOverview",
]);
const editingOption = (key: string, ctrlKey = false) => ({
  altKey: true,
  ctrlKey,
  key,
  metaKey: false,
  shiftKey: false,
  whileEditing: true,
});
const shiftedArrow = (key: string) => ({
  ...editingOption(key),
  shiftKey: true,
  whileEditing: false,
});
// Matches the reference app's navigation and leaves pane creation to the thread router.
const SHORTCUTS: OnirigiriShortcutBindings = {
  ...Object.fromEntries(
    Object.keys(defaultOnirigiriShortcuts)
      .filter((action) => !NAVIGATION_ACTIONS.has(action))
      .map((action) => [action, []]),
  ),
  focusDown: [...defaultOnirigiriShortcuts.focusDown, shiftedArrow("ArrowDown")],
  focusLeft: [...defaultOnirigiriShortcuts.focusLeft, shiftedArrow("ArrowLeft")],
  focusRight: [...defaultOnirigiriShortcuts.focusRight, shiftedArrow("ArrowRight")],
  focusUp: [...defaultOnirigiriShortcuts.focusUp, shiftedArrow("ArrowUp")],
  movePaneDown: defaultOnirigiriShortcuts.movePaneDown.map(editingArrow),
  movePaneLeft: defaultOnirigiriShortcuts.movePaneLeft.map(editingArrow),
  movePaneRight: defaultOnirigiriShortcuts.movePaneRight.map(editingArrow),
  movePaneUp: defaultOnirigiriShortcuts.movePaneUp.map(editingArrow),
  toggleOverview: [editingOption("o"), editingOption("o", true)],
};

function editingArrow(binding: (typeof defaultOnirigiriShortcuts.movePaneDown)[number]) {
  return { ...binding, whileEditing: binding.key.startsWith("Arrow") };
}

const WORKSPACE_CHROME = { WorkspaceControlButton };

function freshLayout(panes: readonly SpatialPane[], mode: WorkspaceLayoutMode) {
  const projectRows = new Map<string, { plane: number; nextSlot: number }>();
  const { scene, cursor } = createWorkspaceScene({
    id: WORKSPACE_ID,
    gridAxes: mode === "strip" ? "horizontal" : "spatial",
    panes: panes.map((pane) => {
      const project = mode === "rows" ? (pane.projectKey ?? "") : "";
      let row = projectRows.get(project);
      if (!row) {
        row = { plane: projectRows.size, nextSlot: 0 };
        projectRows.set(project, row);
      }
      const slotIndex = row.nextSlot++;
      return {
        paneId: pane.id,
        title: pane.title,
        surfaceKind: "thread",
        planeIndex: row.plane,
        slotIndex,
      };
    }),
  });
  return serializeWorkspaceLayout(scene, cursor);
}

function readLayout(key: string): OnirigiriLayout | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    assertOnirigiriLayout(stored as OnirigiriLayout);
    const layout = stored as OnirigiriLayout;
    if (layout.id !== WORKSPACE_ID) return null;
    return "kawaRowSlotsVersion" in layout ? layout : repairLegacyRowSlots(layout);
  } catch {
    return null;
  }
}

export function SpatialEngine({
  panes,
  activePaneId,
  background = false,
  onFocusPane,
  onClosePane,
  onAddPane,
  onExit,
  onNewThread,
  renderPane,
  storageKey = "kawa:spatial-layout",
}: SpatialEngineProps) {
  const gt = useGT();
  const workspace = useRef<OnirigiriWorkspaceHandle>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [preferences, updatePreferences] = useWorkspacePreferences();
  const [focusAnchor, toggleFocusAnchor] = useFocusAnchorPreference();
  const [layoutMode, setLayoutMode] = useLayoutModePreference();
  const [minimapPlacement, setMinimapPlacement] = useMinimapPlacement();
  const [pictures] = useState(panePicturesEnabled);
  const cardWidth = overviewZoomChoices.find(
    ({ value }) => value === preferences.overviewZoom,
  )?.width;
  const maxRowHeight = Math.min(viewport.height, preferences.maxRowHeight || Infinity);
  const maxColumnWidth = Math.max(
    MIN_COLUMN_WIDTH,
    Math.min(Math.floor(viewport.width / 2), preferences.maxColumnWidth || Infinity),
  );
  const compact = preferences.maximizeAll;
  const fresh = freshLayout(panes, layoutMode);
  const insertionAnchors = new Map(
    panes.flatMap(({ id, insertRightOf }) => (insertRightOf ? [[id, insertRightOf] as const] : [])),
  );
  const [initialLayout, setInitialLayout] = useState(() => {
    const saved = readLayout(storageKey);
    return saved ? reconcilePaneLayout(fresh, saved, activePaneId) : fresh;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the external workspace with the pane list and selected pane
  useEffect(() => {
    const instance = workspace.current;
    if (!instance) return;
    const current = instance.getLayout();
    const next = reconcilePaneLayout(fresh, current, activePaneId, insertionAnchors);
    if (JSON.stringify(current.panes) !== JSON.stringify(next.panes)) {
      instance.restoreLayout(next, { keepPresentation: true });
    }
  }, [fresh, activePaneId, insertionAnchors]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow thread selections made outside the canvas
  useEffect(() => {
    if (activePaneId && workspace.current?.getSnapshot().focusedPaneId !== activePaneId) {
      workspace.current?.focusPane(activePaneId, { exitOverview: true });
    }
  }, [activePaneId]);

  function saveLayout(layout: OnirigiriLayout) {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...layout, kawaRowSlotsVersion: 1 }));
    } catch {
      // Storage can be unavailable in private browsing or when the quota is full.
    }
  }

  function followFocusedPane(moving: boolean) {
    const snapshot = workspace.current?.getSnapshot();
    if (background || moving || snapshot?.presentationMode !== "normal") return;
    const paneId = snapshot.focusedPaneId;
    if (paneId && paneId !== activePaneId) onFocusPane(paneId);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- toolbar size limits follow the rendered workspace
  useEffect(() => {
    if (!stage.current) return;
    return observeResize(stage.current, ([entry]) => {
      if (entry) setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- captures pane shortcuts from the active workspace?s composer
  useEffect(() => {
    if (background) return;
    return installComposerNavigation({
      enabled: (editor) =>
        stage.current?.contains(editor) === true &&
        !editor.closest("[inert]") &&
        workspace.current?.getSnapshot().presentationMode === "normal" &&
        !document.querySelector("dialog[open], [role='dialog'][aria-modal='true']"),
      navigate: (direction, editor) => {
        const instance = workspace.current;
        const source = editor.closest<HTMLElement>('[data-onirigiri-slot="pane"]')?.dataset
          .onirigiriPaneId;
        if (!instance || !source) return;
        if (instance.getSnapshot().focusedPaneId !== source) instance.focusPane(source);
        instance.focus(direction);
      },
    });
  }, [background]);

  const openNewThread = useEffectEvent(onNewThread);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the workspace's New pane shortcut while it is active
  useEffect(() => {
    if (background) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.code !== "KeyN" ||
        document.querySelector("[aria-modal='true']")
      )
        return;
      event.preventDefault();
      openNewThread();
    };
    const confirmOverview = (event: KeyboardEvent) => {
      if (
        event.key !== "Enter" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (event.target instanceof Element &&
          event.target.closest(
            "button, a, input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']",
          ))
      )
        return;
      const instance = workspace.current;
      const snapshot = instance?.getSnapshot();
      if (!instance || snapshot?.presentationMode !== "overview") return;
      event.preventDefault();
      if (snapshot.focusedPaneId)
        instance.focusPane(snapshot.focusedPaneId, { exitOverview: true });
      else instance.toggleOverview();
    };
    window.addEventListener("keydown", keydown);
    window.addEventListener("keydown", confirmOverview);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keydown", confirmOverview);
    };
  }, [background]);

  function changePreferences(change: Partial<WorkspacePreferences>) {
    const layout = workspace.current?.getLayout();
    if (layout && (change.columnWidth !== undefined || change.rowHeight !== undefined)) {
      const columns = layout.columns.map((column) => {
        const { widthOverride, ...rest } = column;
        return {
          ...rest,
          ...(change.columnWidth === undefined && widthOverride !== undefined
            ? { widthOverride }
            : {}),
          cells:
            change.rowHeight === undefined
              ? column.cells
              : column.cells.map(({ heightPx: _heightPx, ...cell }) => cell),
        };
      });
      workspace.current?.restoreLayout({ ...layout, columns }, { keepPresentation: true });
    }
    updatePreferences(change);
  }

  function changeLayoutMode(mode: WorkspaceLayoutMode) {
    const layout = freshLayout(panes, mode);
    const next = reconcilePaneLayout(layout, layout, activePaneId);
    saveLayout(next);
    setInitialLayout(next);
    setLayoutMode(mode);
  }

  return (
    <WorkspaceTooltips>
      <div
        ref={stage}
        // oxlint-disable-next-line shadcn/no-unknown-classes -- scoped workspace styles are in workspaceToolbar.css
        className="spatial-workspace relative flex h-full min-h-0 w-full flex-col overflow-hidden"
        data-spatial-navigation-bar={preferences.navigationBar}
        data-spatial-compact={compact}
        data-spatial-show-grid={preferences.showGrid}
      >
        <WorkspaceToolbar
          focusAnchor={focusAnchor}
          onToggleAnchor={toggleFocusAnchor}
          preferences={preferences}
          focusedRowHeight={null}
          maxRowHeight={maxRowHeight || null}
          maxColumnWidth={maxColumnWidth}
          onPreferencesChange={changePreferences}
          layoutMode={layoutMode}
          onLayoutModeChange={changeLayoutMode}
          controlsRef={setControls}
          shortcuts={SHORTCUTS}
        />
        {/* Onirigiri reads the grid axes when the engine mounts. */}
        <OnirigiriWorkspace
          key={layoutMode}
          ref={workspace}
          ariaLabel={gt`Thread workspace`}
          className="min-h-0 w-full flex-1"
          chromeComponents={WORKSPACE_CHROME}
          workspaceId={WORKSPACE_ID}
          initialLayout={initialLayout}
          liveContent
          gridAxes={layoutMode === "strip" ? "horizontal" : "spatial"}
          panePictures={pictures}
          desktopControlsContainer={preferences.navigationBar ? null : controls}
          showMinimap={preferences.showMinimap}
          minimapPlacement={minimapPlacement}
          onMinimapPlacementChange={setMinimapPlacement}
          focusAnchor={focusAnchor}
          focusPaneOnPointer={preferences.focusOnClick}
          {...(cardWidth === undefined
            ? {}
            : { overviewCardMinWidthPx: cardWidth, overviewCardMaxWidthPx: cardWidth })}
          compactBreakpoint={compact ? Number.POSITIVE_INFINITY : 0}
          allowResizedPanesToOverflowViewport
          paneDefaults={{
            width: compact ? "viewport" : Math.min(preferences.columnWidth, maxColumnWidth),
            height: compact ? "viewport" : preferences.rowHeight,
            ...(compact || !preferences.maxRowHeight
              ? {}
              : { maxHeight: preferences.maxRowHeight }),
            ...(compact || !preferences.maxColumnWidth
              ? {}
              : { maxWidth: preferences.maxColumnWidth }),
            resizeEdges: ["top", "right", "bottom", "left"],
          }}
          shortcutScope={background ? "workspace" : "application"}
          shortcuts={SHORTCUTS}
          onLayoutChange={saveLayout}
          onFocusedPaneFrame={(_frame, moving) => followFocusedPane(moving)}
          onPaneClose={(pane) => {
            onClosePane(pane.paneId);
            return false;
          }}
          renderPane={(pane, state) => (
            <ChatPaneControlsContext
              value={{
                maximized: state.maximized || compact,
                addPane: () => onAddPane?.(pane.paneId),
                closePane: () => onClosePane(pane.paneId),
                toggleMaximized: () => {
                  if (compact) updatePreferences({ maximizeAll: false });
                  else workspace.current?.togglePaneMaximized(pane.paneId);
                },
              }}
            >
              {renderPane(pane.paneId, state)}
            </ChatPaneControlsContext>
          )}
        />
        <div className="absolute bottom-2 left-2 z-30 flex items-center gap-1">
          <WorkspaceTooltipButton
            tooltip={gt`New thread`}
            aria-label={gt`New thread`}
            onClick={onNewThread}
          >
            <Plus />
          </WorkspaceTooltipButton>
          <WorkspaceTooltipButton
            tooltip={gt`Single thread`}
            aria-label={gt`Single thread`}
            onClick={onExit}
          >
            <PanelTopIcon />
          </WorkspaceTooltipButton>
        </div>
      </div>
    </WorkspaceTooltips>
  );
}
