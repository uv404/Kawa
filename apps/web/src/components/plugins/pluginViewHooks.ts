import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom, AsyncResult } from "effect/reactivity";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { getDocumentActivity, subscribeDocumentActivity } from "~/lib/documentActivity";
import { pluginEnvironment, usePluginSnapshot } from "~/state/plugins";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useNavigate } from "@tanstack/react-router";
import { type ThreadId } from "@t3tools/contracts";
import { readThreadGrid, updateThreadGrid, useThreadGrid } from "../../threadGridStore";
import { resolveThreadLayoutCommand, type ThreadLayoutCommand } from "../../threadLayoutCommands";
import { buildThreadRouteParams } from "../../threadRoutes";

const PLUGIN_REFRESH_MIN_MS = 30_000;

export interface PluginViewTarget {
  readonly environmentId: EnvironmentId;
  readonly pluginId: string;
  /** False while the view's placement is mounted but not shown, e.g. a closed side panel. */
  readonly shown: boolean;
}

export const PluginViewContext = createContext<PluginViewTarget | null>(null);

const usePluginViewTarget = () => {
  const target = useContext(PluginViewContext);
  if (target === null) throw new Error("Plugin hooks only work inside a plugin view.");
  return target;
};

/** Device-owned layout actions. Opening a thread uses the plugin's environment by default. */
export function usePluginLayout() {
  const view = usePluginViewTarget();
  const [state] = useThreadGrid();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const primaryPlugins = usePluginSnapshot(primaryEnvironmentId);
  const plugins = usePluginSnapshot(view.environmentId);
  const safeMode =
    (primaryPlugins?.some((plugin) => plugin.safeMode) ?? false) ||
    (plugins?.some((plugin) => plugin.safeMode) ?? false);
  const navigate = useNavigate();
  const run = (command: ThreadLayoutCommand) => {
    if (safeMode) return { ok: false as const, reason: "safe-mode" as const };
    if (!view.shown) return { ok: false as const, reason: "view-hidden" as const };
    const result = resolveThreadLayoutCommand(readThreadGrid(), command);
    if (!result.ok) return result;
    updateThreadGrid(() => result.state);
    if (result.target?.kind === "server")
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(result.target.threadRef),
      });
    else if (result.target?.kind === "draft")
      void navigate({ to: "/draft/$draftId", params: { draftId: result.target.draftId } });
    else if (command.method === "part.hide" || command.method === "part.focus")
      void navigate({ to: "/" });
    return { ok: true as const, part: result.part };
  };
  return {
    mode: safeMode ? "classic" : state.mode,
    focusedPart: safeMode || state.mode === "classic" ? "main" : state.focusedPartId,
    parts:
      safeMode || state.mode === "classic"
        ? ["main"]
        : ["t1", "t2", "t3", "t4"].filter((id) => !state.hidden.some((hidden) => hidden === id)),
    openThread: (input: { threadId: ThreadId; environmentId?: EnvironmentId; part?: string }) =>
      run({
        method: "thread.open",
        part: input.part,
        target: {
          kind: "server",
          threadRef: {
            environmentId: input.environmentId ?? view.environmentId,
            threadId: input.threadId,
          },
        },
      }),
    focusPart: (part: string) => run({ method: "part.focus", part }),
    showPart: (part: string) => run({ method: "part.show", part }),
    hidePart: (part: string) => run({ method: "part.hide", part }),
  };
}

/** Shown in its placement and the app is in the foreground. */
const useViewActive = (shown: boolean) =>
  useSyncExternalStore(subscribeDocumentActivity, () => getDocumentActivity().visible) && shown;

const NOT_SUBSCRIBED: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>> = Atom.make(
  AsyncResult.initial(),
);

/**
 * The latest value the plugin's server code published on `channel`, `undefined` until one arrives.
 * Subscribed only while the view is showing, so hidden views cost no traffic.
 */
export function usePluginChannel(channel: string): unknown {
  const target = usePluginViewTarget();
  const active = useViewActive(target.shown);
  const atom: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>> = active
    ? pluginEnvironment.channel({
        environmentId: target.environmentId,
        input: { pluginId: target.pluginId, channel },
      })
    : NOT_SUBSCRIBED;
  const result = useAtomValue(atom);
  return AsyncResult.isSuccess(result) ? result.value : undefined;
}

/**
 * Runs `load` now and again every `everyMs` (at least 30 s) while the view is showing. A hidden view
 * or a backgrounded app pauses it; showing it again loads at once if the interval has passed.
 */
export function usePluginRefresh<T>(
  load: () => Promise<T>,
  everyMs: number,
): { readonly value: T | undefined; readonly error: string | undefined } {
  const target = usePluginViewTarget();
  const active = useViewActive(target.shown);
  return useRefresh(load, everyMs, active);
}

export function usePluginPreviewRefresh<T>(load: () => Promise<T>, everyMs: number) {
  return useRefresh(load, everyMs, true);
}

export function pluginPreviewChannel(): undefined {
  return undefined;
}

const unavailablePreviewLayout = () => ({
  ok: false as const,
  reason: "preview-unavailable" as const,
});

export function pluginPreviewLayout() {
  return {
    mode: "classic" as const,
    focusedPart: null,
    parts: [] as string[],
    openThread: unavailablePreviewLayout,
    focusPart: unavailablePreviewLayout,
    showPart: unavailablePreviewLayout,
    hidePart: unavailablePreviewLayout,
  };
}

function useRefresh<T>(load: () => Promise<T>, everyMs: number, active: boolean) {
  const [state, setState] = useState<{ readonly value: T | undefined; readonly error?: string }>({
    value: undefined,
  });
  const lastLoadAt = useRef(0);
  const runLoad = useEffectEvent(load);
  const interval = Math.max(everyMs, PLUGIN_REFRESH_MIN_MS);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer that runs only while the view is shown and the app is in the foreground
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      lastLoadAt.current = Date.now();
      try {
        const value = await runLoad();
        if (!stopped) setState({ value });
      } catch (cause) {
        const error = cause instanceof Error ? cause.message : String(cause);
        if (!stopped) setState((previous) => ({ value: previous.value, error }));
      }
      // The next wait starts after this load, so a slow load never stacks up calls.
      if (!stopped) timer = setTimeout(tick, interval);
    };
    timer = setTimeout(tick, Math.max(0, lastLoadAt.current + interval - Date.now()));
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, interval]);

  return { value: state.value, error: state.error };
}
