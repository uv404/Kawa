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
import { pluginEnvironment } from "~/state/plugins";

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
