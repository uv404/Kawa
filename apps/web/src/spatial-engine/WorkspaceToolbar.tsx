/* oxlint-disable shadcn/no-unknown-classes -- the copied toolbar classes are defined in workspaceToolbar.css */
import {
  formatOnirigiriShortcut,
  getOnirigiriShortcutBindings,
  type OnirigiriShortcutBinding,
  type OnirigiriShortcutBindings,
  type WorkspaceFocusAnchor,
} from "@riteofstring/onirigiri";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { T, useGT, useMessages } from "gt-react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isMacPlatform } from "~/lib/utils";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";

import { FocusAnchorToggle } from "./FocusAnchorToggle";
import {
  DEFAULT_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  overviewZoomChoices,
  panePicturesEnabled,
  setPanePicturesEnabled,
  type WorkspacePreferences,
} from "./useWorkspacePreferences";
import { WorkspaceTooltipButton as Button } from "./WorkspaceTooltips";
import { type WorkspaceShortcut, WorkspaceShortcutsDialog } from "./WorkspaceShortcutsDialog";

const NEW_PANE_BINDING = {
  altKey: true,
  ctrlKey: false,
  key: "n",
  metaKey: false,
  shiftKey: false,
};

export function WorkspaceToolbar({
  focusAnchor,
  onToggleAnchor,
  controlsRef,
  shortcuts,
  preferences,
  focusedRowHeight,
  maxRowHeight,
  maxColumnWidth,
  onPreferencesChange,
  layoutMode,
  onLayoutModeChange,
}: {
  focusAnchor: WorkspaceFocusAnchor;
  onToggleAnchor: () => void;
  controlsRef: (element: HTMLDivElement | null) => void;
  shortcuts: OnirigiriShortcutBindings;
  preferences: WorkspacePreferences;
  focusedRowHeight: number | null;
  maxRowHeight: number | null;
  maxColumnWidth: number | null;
  onPreferencesChange: (change: Partial<WorkspacePreferences>) => void;
  layoutMode: "strip" | "rows";
  onLayoutModeChange: (mode: "strip" | "rows") => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [pictures] = useState(panePicturesEnabled);
  const [popup, setPopup] = useState<"zoom" | "rows" | "columns" | null>(null);
  const popupRef = useRef(popup);
  const mouseHoverRef = useRef(false);
  const pointerInsideRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusOnOpenRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const advancedRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const advancedId = useId();
  const focusBinding = getOnirigiriShortcutBindings("focusLeft", shortcuts).find(
    (binding) => binding.key === "ArrowLeft",
  );
  const moveBinding = getOnirigiriShortcutBindings("movePaneLeft", shortcuts).find(
    (binding) => binding.key === "ArrowLeft",
  );
  const editingFocusBinding = getOnirigiriShortcutBindings("focusLeft", shortcuts).find(
    (binding) => binding.key === "ArrowLeft" && binding.shiftKey,
  );
  const overviewBinding = getOnirigiriShortcutBindings("toggleOverview", shortcuts).find(
    (binding) => binding.whileEditing && !binding.ctrlKey,
  );
  const arrows = (binding: OnirigiriShortcutBinding) => [
    ...formatOnirigiriShortcut(binding).keys.slice(0, -1),
    "Arrows",
  ];
  const shortcutList: WorkspaceShortcut[] = [
    ...(focusBinding
      ? [
          {
            label: gt`Move between panes`,
            ...(isMacPlatform(navigator.platform)
              ? { detail: gt`In the composer, at the edge of the text` }
              : {}),
            keys: arrows(focusBinding),
          },
        ]
      : []),
    ...(editingFocusBinding
      ? [
          {
            label: gt`Move between panes while typing`,
            detail: gt`With no text selected`,
            keys: arrows(editingFocusBinding),
          },
        ]
      : []),
    ...(moveBinding ? [{ label: gt`Move the focused pane`, keys: arrows(moveBinding) }] : []),
    ...(overviewBinding
      ? [{ label: gt`Overview`, keys: formatOnirigiriShortcut(overviewBinding).keys }]
      : []),
    { label: gt`New pane`, keys: formatOnirigiriShortcut(NEW_PANE_BINDING).keys },
  ];
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const rowHeight = preferences.maximizeAll
    ? "viewport"
    : (focusedRowHeight ?? preferences.rowHeight);
  const rowsCapped =
    layoutMode !== "strip" &&
    preferences.maxRowHeight > 0 &&
    maxRowHeight === preferences.maxRowHeight;
  const rowsLabel = rowHeightLabel(rowHeight, maxRowHeight, rowsCapped, gt`Full view`);
  const columnWidth = clampColumnWidth(preferences.columnWidth, maxColumnWidth);

  const cancelClose = useStableCallback(() => {
    if (closeTimerRef.current === null) return;
    clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  });

  const close = useStableCallback(() => {
    cancelClose();
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && containerRef.current?.contains(focused)) {
      focused.blur();
    }
    setOpen(false);
    setPopup(null);
    popupRef.current = null;
  });

  const scheduleClose = useStableCallback(() => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (pointerInsideRef.current || popupRef.current !== null) return;
      const focused = document.activeElement;
      if (
        focused &&
        (containerRef.current?.contains(focused) || focused.closest(POPUP_SELECTOR)) &&
        focused.matches(":focus-visible")
      )
        return;
      close();
    }, 600);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the hover timer when the toolbar unmounts
  useEffect(() => cancelClose, [cancelClose]);

  const popupChange = (name: "zoom" | "rows" | "columns") => (next: boolean) => {
    const current = next ? name : popupRef.current === name ? null : popupRef.current;
    popupRef.current = current;
    setPopup(current);
    if (next) cancelClose();
    else if (mouseHoverRef.current && !pointerInsideRef.current) scheduleClose();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the advanced trigger when the toolbar opens from the keyboard
  useLayoutEffect(() => {
    if (open && focusOnOpenRef.current) {
      focusOnOpenRef.current = false;
      advancedRef.current?.focus();
    }
  }, [open]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to native hover, focus, and dismiss events on the toolbar
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const enter = (event: PointerEvent) => {
      cancelClose();
      mouseHoverRef.current = event.pointerType === "mouse";
      pointerInsideRef.current = true;
      if (event.pointerType === "mouse") setOpen(true);
    };
    const contains = (target: EventTarget | null) =>
      target instanceof Node &&
      (container.contains(target) || (target instanceof Element && target.closest(POPUP_SELECTOR)));
    const leave = (event: PointerEvent) => {
      pointerInsideRef.current = false;
      if (event.pointerType === "mouse") scheduleClose();
    };
    const blur = (event: FocusEvent) => {
      if (pointerInsideRef.current && (mouseHoverRef.current || event.relatedTarget === null))
        return;
      if (
        closeTimerRef.current === null &&
        popupRef.current === null &&
        !contains(event.relatedTarget)
      ) {
        close();
      }
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !open || popupRef.current !== null) return;
      event.preventDefault();
      event.stopPropagation();
      if (advanced) {
        advancedRef.current?.focus();
        setAdvanced(false);
      } else {
        triggerRef.current?.focus();
        close();
      }
    };
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !contains(event.target)) {
        close();
      }
    };
    container.addEventListener("pointerenter", enter);
    container.addEventListener("pointerleave", leave);
    container.addEventListener("focusout", blur);
    container.addEventListener("keydown", keyDown);
    if (open) document.addEventListener("pointerdown", dismiss, true);
    return () => {
      container.removeEventListener("pointerenter", enter);
      container.removeEventListener("pointerleave", leave);
      container.removeEventListener("focusout", blur);
      container.removeEventListener("keydown", keyDown);
      document.removeEventListener("pointerdown", dismiss, true);
    };
  }, [advanced, cancelClose, close, open, scheduleClose]);

  return (
    <div
      ref={containerRef}
      className="spatial-workspace-controls"
      data-spatial-workspace-controls=""
    >
      <div className="spatial-workspace-controls__surface" data-expanded={open}>
        <div
          id={panelId}
          className="spatial-workspace-controls__reveal"
          data-expanded={open}
          aria-hidden={!open}
          inert={!open}
        >
          <div className="spatial-workspace-controls__actions">
            <Button
              ref={advancedRef}
              aria-label={gt`Advanced workspace controls`}
              aria-controls={advancedId}
              aria-expanded={advanced}
              tooltip={gt`Advanced workspace controls`}
              onClick={() => setAdvanced(!advanced)}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="M2 4h12M2 8h12M2 12h12" />
                <path d="M5 2v4M11 6v4M7 10v4" strokeWidth="3" />
              </svg>
            </Button>
            <div
              id={advancedId}
              className="spatial-workspace-controls__reveal spatial-workspace-controls__settings"
              data-expanded={advanced}
              aria-hidden={!advanced}
              inert={!advanced}
            >
              <div className="spatial-workspace-controls__advanced">
                <SizePopover
                  label={gt`Zoom`}
                  value={messages(
                    overviewZoomChoices.find((choice) => choice.value === preferences.overviewZoom)!
                      .label,
                  )}
                  open={popup === "zoom"}
                  onOpenChange={popupChange("zoom")}
                >
                  <div
                    className="spatial-workspace-controls__choices"
                    role="radiogroup"
                    aria-label={gt`Overview zoom`}
                  >
                    {overviewZoomChoices.map((choice) => (
                      <button
                        key={choice.value}
                        type="button"
                        role="radio"
                        aria-checked={preferences.overviewZoom === choice.value}
                        className="spatial-workspace-controls__text-button"
                        onClick={() => {
                          onPreferencesChange({ overviewZoom: choice.value });
                          popupChange("zoom")(false);
                        }}
                      >
                        {messages(choice.label)}
                      </button>
                    ))}
                  </div>
                </SizePopover>
                <SizePopover
                  label={gt`Rows`}
                  value={rowsLabel}
                  open={popup === "rows"}
                  onOpenChange={popupChange("rows")}
                >
                  <RowHeightControl
                    height={rowHeight}
                    maximum={maxRowHeight}
                    capped={rowsCapped}
                    onChange={(rowHeight) => onPreferencesChange({ rowHeight, maximizeAll: false })}
                  />
                  {layoutMode === "strip" ? null : (
                    <MaxSizeControl
                      label={gt`Max`}
                      ariaLabel={gt`Maximum row height in pixels`}
                      minimum={MIN_ROW_HEIGHT}
                      size={preferences.maxRowHeight}
                      onChange={(maxRowHeight) => onPreferencesChange({ maxRowHeight })}
                    />
                  )}
                </SizePopover>
                <SizePopover
                  label={gt`Columns`}
                  value={`${columnWidth}px`}
                  open={popup === "columns"}
                  onOpenChange={popupChange("columns")}
                >
                  <ColumnWidthControl
                    width={preferences.columnWidth}
                    maximum={maxColumnWidth}
                    onChange={(columnWidth) =>
                      onPreferencesChange({ columnWidth, maximizeAll: false })
                    }
                  />
                  <MaxSizeControl
                    label={gt`Max`}
                    ariaLabel={gt`Maximum column width in pixels`}
                    minimum={MIN_COLUMN_WIDTH}
                    size={preferences.maxColumnWidth}
                    onChange={(maxColumnWidth) => onPreferencesChange({ maxColumnWidth })}
                  />
                </SizePopover>
                <span className="spatial-workspace-controls__options">
                  <Button
                    aria-label={
                      preferences.navigationBar ? gt`Hide navigation bar` : gt`Show navigation bar`
                    }
                    aria-pressed={preferences.navigationBar}
                    tooltip={
                      preferences.navigationBar
                        ? gt`Hide the navigation bar`
                        : gt`Show the navigation bar along the bottom`
                    }
                    onClick={() =>
                      onPreferencesChange({ navigationBar: !preferences.navigationBar })
                    }
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    >
                      <rect x="2" y="2" width="12" height="12" rx="1.5" />
                      <path d="M2 10.5h12M6 12.5h4" />
                    </svg>
                  </Button>
                  <Button
                    aria-label={
                      preferences.focusOnClick ? gt`Keep focus on click` : gt`Focus pane on click`
                    }
                    aria-pressed={preferences.focusOnClick}
                    tooltip={
                      preferences.focusOnClick
                        ? gt`Clicking a pane focuses it and brings it into view`
                        : gt`Clicking a pane leaves the focus ring and view where they are`
                    }
                    onClick={() => onPreferencesChange({ focusOnClick: !preferences.focusOnClick })}
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    >
                      <path d="M7 1.5H2.5a1 1 0 0 0-1 1V7M14.5 7V2.5a1 1 0 0 0-1-1H9M1.5 9v4.5a1 1 0 0 0 1 1H7" />
                      <path d="M9 9l5.5 2-2.5 1-1 2.5z" />
                    </svg>
                  </Button>
                  <FocusAnchorToggle focusAnchor={focusAnchor} onToggle={onToggleAnchor} />
                  <Button
                    aria-label={gt`Pane pictures`}
                    aria-pressed={pictures}
                    tooltip={
                      pictures
                        ? gt`Pane pictures on: smoother motion. Click to keep every pane live (reloads)`
                        : gt`Every pane live: no pictures. Click to turn pane pictures on (reloads)`
                    }
                    onClick={() => setPanePicturesEnabled(!pictures)}
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    >
                      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
                      <path d="M1.5 11l4-4 3 3 2-2 4 4" />
                      <circle cx="11" cy="5.5" r="1" />
                    </svg>
                  </Button>
                  <Button
                    aria-label={gt`Keyboard shortcuts`}
                    aria-haspopup="dialog"
                    tooltip={gt`Keyboard shortcuts`}
                    onClick={() => setShortcutsOpen(true)}
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    >
                      <rect x="1.5" y="3.5" width="13" height="9" rx="1.5" />
                      <path d="M4.5 6.5h.01M7 6.5h.01M9.5 6.5h.01M12 6.5h.01M5 9.5h6" />
                    </svg>
                  </Button>
                </span>
              </div>
            </div>
            <Button
              aria-label={gt`Full screen panes`}
              aria-pressed={preferences.maximizeAll}
              tooltip={gt`Full screen panes`}
              onClick={() => onPreferencesChange({ maximizeAll: !preferences.maximizeAll })}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                {preferences.maximizeAll ? (
                  <>
                    <rect x="2" y="5" width="9" height="9" rx="1" />
                    <path d="M5 2h8a1 1 0 0 1 1 1v8" />
                  </>
                ) : (
                  <>
                    <path d="M6 2H2v4m8-4h4v4M2 10v4h4m8-4v4h-4" />
                    <rect x="5" y="5" width="6" height="6" rx="1" />
                  </>
                )}
              </svg>
            </Button>
            <Button
              aria-label={gt`Minimap`}
              aria-pressed={preferences.showMinimap}
              tooltip={preferences.showMinimap ? gt`Hide minimap` : gt`Show minimap`}
              onClick={() => onPreferencesChange({ showMinimap: !preferences.showMinimap })}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
                <rect x="8" y="8" width="4.5" height="3.5" rx="0.5" />
              </svg>
            </Button>
            <Button
              aria-label={preferences.showGrid ? gt`Hide grid` : gt`Show grid`}
              aria-pressed={preferences.showGrid}
              tooltip={
                preferences.showGrid
                  ? gt`Hide the empty pane slots`
                  : gt`Show the empty pane slots around your panes`
              }
              onClick={() => onPreferencesChange({ showGrid: !preferences.showGrid })}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="2 1.5"
              >
                <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1" />
                <rect x="9" y="1.5" width="5.5" height="5.5" rx="1" />
                <rect x="1.5" y="9" width="5.5" height="5.5" rx="1" />
                <rect x="9" y="9" width="5.5" height="5.5" rx="1" />
              </svg>
            </Button>
            <Button
              aria-label={
                layoutMode === "strip" ? gt`Switch to 2D layout` : gt`Switch to strip layout`
              }
              tooltip={
                layoutMode === "strip"
                  ? gt`Switch to the 2D layout: one row per project`
                  : gt`Switch to the strip layout: every thread in one row`
              }
              onClick={() => onLayoutModeChange(layoutMode === "strip" ? "rows" : "strip")}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                {layoutMode === "strip" ? (
                  <>
                    <rect x="1.5" y="2" width="7" height="4.5" rx="1" />
                    <rect x="11" y="2" width="3.5" height="4.5" rx="1" />
                    <rect x="1.5" y="9.5" width="3.5" height="4.5" rx="1" />
                    <rect x="7.5" y="9.5" width="7" height="4.5" rx="1" />
                  </>
                ) : (
                  <>
                    <rect x="1" y="4.5" width="3" height="7" rx="1" />
                    <rect x="6.5" y="4.5" width="3" height="7" rx="1" />
                    <rect x="12" y="4.5" width="3" height="7" rx="1" />
                  </>
                )}
              </svg>
            </Button>
            <div ref={controlsRef} />
          </div>
        </div>
        <Button
          ref={triggerRef}
          size="icon"
          aria-label={gt`Workspace controls`}
          aria-controls={panelId}
          aria-expanded={open}
          tooltip={gt`Workspace controls`}
          onClick={(event) => {
            if (event.detail > 0 && mouseHoverRef.current) {
              setOpen(true);
              return;
            }
            if (open) close();
            else {
              focusOnOpenRef.current = event.detail === 0;
              setOpen(true);
            }
          }}
        >
          <OnirigiriMark />
        </Button>
      </div>
      <WorkspaceShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        shortcuts={shortcutList}
      />
    </div>
  );
}

function OnirigiriMark() {
  return (
    <svg
      aria-hidden="true"
      className="size-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9.4 4.5a3 3 0 0 1 5.2 0l6 10.5a3 3 0 0 1-2.6 4.5H6A3 3 0 0 1 3.4 15Z" />
      <path d="M9 19.5v-5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v5" />
    </svg>
  );
}

const POPUP_SELECTOR = "[data-spatial-workspace-popup]";

function SizePopover({
  label,
  value,
  open,
  onOpenChange,
  children,
}: {
  label: string;
  value: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={<button className="spatial-workspace-controls__text-button" />}
        aria-label={`${label}: ${value}`}
      >
        <span>{label}</span>
        <span className="spatial-workspace-controls__text-value">{value}</span>
      </PopoverTrigger>
      <PopoverPopup data-spatial-workspace-popup="" side="top" padding="compact">
        <div className="spatial-workspace-controls__popover">{children}</div>
      </PopoverPopup>
    </Popover>
  );
}

function rowHeightRange(height: WorkspacePreferences["rowHeight"], maximum: number | null) {
  const max = maximum ?? MIN_ROW_HEIGHT;
  const min = Math.min(MIN_ROW_HEIGHT, max);
  const value = Math.max(min, Math.min(max, height === "viewport" ? max : height));
  return { min, max, value };
}

function rowHeightLabel(
  height: WorkspacePreferences["rowHeight"],
  maximum: number | null,
  capped: boolean,
  fullViewLabel: string,
) {
  const { max, value } = rowHeightRange(height, maximum);
  return value === max && !capped ? fullViewLabel : `${value}px`;
}

function clampColumnWidth(width: number, maximum: number | null) {
  const max = Math.max(MIN_COLUMN_WIDTH, maximum ?? MIN_COLUMN_WIDTH);
  return Math.max(MIN_COLUMN_WIDTH, Math.min(max, width));
}

function RowHeightControl({
  height,
  maximum,
  capped,
  onChange,
}: {
  height: WorkspacePreferences["rowHeight"];
  maximum: number | null;
  capped: boolean;
  onChange: (height: WorkspacePreferences["rowHeight"]) => void;
}) {
  const gt = useGT();
  const { min, max, value } = rowHeightRange(height, maximum);
  const progress = max === min ? 100 : ((value - min) / (max - min)) * 100;
  return (
    <label className="spatial-workspace-controls__field">
      <span>
        <T>Height</T>
      </span>
      <span className="spatial-workspace-controls__height">
        <input
          className="settings-slider w-full"
          type="range"
          min={min}
          max={max}
          step={1}
          disabled={maximum === null || min === max}
          aria-label={gt`Row height in pixels`}
          aria-description={gt`Applies to all rows and leaves full screen panes. The maximum follows the view height.`}
          aria-valuetext={value === max && !capped ? gt`Full view height` : `${value} pixels`}
          value={value}
          style={
            {
              "--settings-slider-progress": `${progress}%`,
              "--settings-slider-fill-offset": `${0.5 - progress / 100}rem`,
            } as CSSProperties
          }
          onChange={(event) => {
            const next = event.currentTarget.valueAsNumber;
            if (next !== value) onChange(next === max ? "viewport" : next);
          }}
          onDoubleClick={() => onChange("viewport")}
        />
      </span>
      <span className="spatial-workspace-controls__height-value" aria-hidden="true">
        {value === max && !capped ? gt`Full view` : `${value}px`}
      </span>
    </label>
  );
}

function MaxSizeControl({
  label,
  ariaLabel,
  minimum,
  size,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  minimum: number;
  size: number;
  onChange: (size: number) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const next = Number(draft);
    if (!Number.isFinite(next) || next < 0) return;
    const rounded = Math.round(next);
    onChange(rounded === 0 ? 0 : Math.max(minimum, rounded));
  };
  return (
    <label className="spatial-workspace-controls__field">
      <span>{label}</span>
      <Input
        nativeInput
        size="sm"
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        className="w-16"
        aria-label={ariaLabel}
        aria-description={gt`0 turns the limit off.`}
        value={draft ?? String(size)}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") setDraft(null);
        }}
      />
      <span aria-hidden="true">{size === 0 ? gt`Off` : "px"}</span>
    </label>
  );
}

function ColumnWidthControl({
  width,
  maximum,
  onChange,
}: {
  width: number;
  maximum: number | null;
  onChange: (width: number) => void;
}) {
  const gt = useGT();
  const max = Math.max(MIN_COLUMN_WIDTH, maximum ?? MIN_COLUMN_WIDTH);
  const value = clampColumnWidth(width, maximum);
  const progress =
    max === MIN_COLUMN_WIDTH ? 100 : ((value - MIN_COLUMN_WIDTH) / (max - MIN_COLUMN_WIDTH)) * 100;
  return (
    <label className="spatial-workspace-controls__field">
      <span>
        <T>Width</T>
      </span>
      <span className="spatial-workspace-controls__height">
        <input
          className="settings-slider w-full"
          type="range"
          min={MIN_COLUMN_WIDTH}
          max={max}
          step={1}
          disabled={maximum === null || max === MIN_COLUMN_WIDTH}
          aria-label={gt`Column width in pixels`}
          aria-description={gt`Applies to all columns and leaves full screen panes. The maximum is half the view width.`}
          aria-valuetext={`${value} pixels`}
          value={value}
          style={
            {
              "--settings-slider-progress": `${progress}%`,
              "--settings-slider-fill-offset": `${0.5 - progress / 100}rem`,
            } as CSSProperties
          }
          onChange={(event) => {
            const next = event.currentTarget.valueAsNumber;
            if (next !== value) onChange(next);
          }}
          onDoubleClick={() => onChange(DEFAULT_COLUMN_WIDTH)}
        />
      </span>
      <span className="spatial-workspace-controls__height-value" aria-hidden="true">
        {`${value}px`}
      </span>
    </label>
  );
}
