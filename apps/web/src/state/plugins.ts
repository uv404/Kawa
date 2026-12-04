import { useAtomValue } from "@effect/atom-react";
import { createPluginEnvironmentAtoms } from "@t3tools/client-runtime/state/plugins";
import {
  type EnvironmentId,
  type KeybindingCommand,
  parseDraftPluginKey,
  type PluginInfo,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";

export const pluginEnvironment = createPluginEnvironmentAtoms(connectionAtomRuntime);

const NO_PLUGINS: ReadonlyArray<PluginInfo> = [];
const pendingPlugins = Atom.make(AsyncResult.initial<ReadonlyArray<PluginInfo>>());

export const usePluginSnapshot = (environmentId: EnvironmentId | null) =>
  AsyncResult.getOrElse(
    useAtomValue(
      environmentId === null
        ? pendingPlugins
        : pluginEnvironment.list({ environmentId, input: {} }),
    ),
    () => null,
  );

/** A draft that has since been kept lives on under its own id; anything else is unchanged. */
export function keptPluginId(plugins: ReadonlyArray<PluginInfo>, pluginId: string) {
  const draft = parseDraftPluginKey(pluginId);
  return draft !== undefined &&
    !plugins.some((plugin) => plugin.id === pluginId) &&
    plugins.some((plugin) => plugin.id === draft.pluginId)
    ? draft.pluginId
    : pluginId;
}

/** The environment's plugins with their status, live; empty until the first answer. */
export const usePlugins = (environmentId: EnvironmentId): ReadonlyArray<PluginInfo> =>
  usePluginSnapshot(environmentId) ?? NO_PLUGINS;

type PluginPaletteAction = {
  readonly environmentId: EnvironmentId;
  readonly pluginId: string;
  readonly pluginName: string;
  readonly revision: string;
  readonly actionId: string;
  readonly title: string;
};

export function pluginPaletteActions(
  environmentId: EnvironmentId,
  plugins: ReadonlyArray<PluginInfo>,
) {
  const actions = new Map<KeybindingCommand, PluginPaletteAction>();
  for (const plugin of plugins) {
    // Palette actions are not tied to a thread, so drafts never add any.
    if (plugin.error !== undefined || plugin.disabled || plugin.safeMode || !plugin.manifest) {
      continue;
    }
    if (plugin.draftThreadId !== undefined) continue;
    for (const action of plugin.manifest.commandPaletteActions ?? []) {
      actions.set(`plugin.${plugin.id}.${action.id}`, {
        environmentId,
        pluginId: plugin.id,
        pluginName: plugin.manifest.name,
        revision: plugin.revision,
        actionId: action.id,
        title: action.title,
      });
    }
  }
  return actions;
}

const NO_PLUGIN_PALETTE_ACTIONS: ReadonlyMap<KeybindingCommand, PluginPaletteAction> = new Map();

// Global shortcuts are configured on the primary environment.
export const primaryPluginPaletteActionsAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null || !get(pluginEnvironment.call.permissionAtom(environmentId))) {
    return NO_PLUGIN_PALETTE_ACTIONS;
  }
  const plugins = get(pluginEnvironment.list({ environmentId, input: {} }));
  return AsyncResult.isSuccess(plugins)
    ? pluginPaletteActions(environmentId, plugins.value)
    : NO_PLUGIN_PALETTE_ACTIONS;
});

export async function fetchPluginResource(
  environmentId: EnvironmentId,
  path: string,
  searchParams?: Record<string, string>,
) {
  const result = await Effect.runPromise(
    pluginEnvironment.readResource.run(appAtomRegistry, {
      environmentId,
      input: { path, ...(searchParams === undefined ? {} : { searchParams }) },
    }),
  );
  return new Response(result.body, {
    status: result.status,
    headers: { "content-type": result.contentType },
  });
}
