import { useAtomValue } from "@effect/atom-react";
import { createPluginEnvironmentAtoms } from "@t3tools/client-runtime/state/plugins";
import type { EnvironmentId, PluginInfo } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";

export const pluginEnvironment = createPluginEnvironmentAtoms(connectionAtomRuntime);

const NO_PLUGINS: ReadonlyArray<PluginInfo> = [];

/** The environment's plugins with their status, live; empty until the first answer. */
export const usePlugins = (environmentId: EnvironmentId): ReadonlyArray<PluginInfo> =>
  AsyncResult.getOrElse(
    useAtomValue(pluginEnvironment.list({ environmentId, input: {} })),
    () => NO_PLUGINS,
  );
