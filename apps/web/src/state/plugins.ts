import { useAtomValue } from "@effect/atom-react";
import { createPluginEnvironmentAtoms } from "@t3tools/client-runtime/state/plugins";
import type { EnvironmentId, PluginInfo } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";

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

/** The environment's plugins with their status, live; empty until the first answer. */
export const usePlugins = (environmentId: EnvironmentId): ReadonlyArray<PluginInfo> =>
  usePluginSnapshot(environmentId) ?? NO_PLUGINS;
