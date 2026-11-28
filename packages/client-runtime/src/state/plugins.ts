import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

export function createPluginEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:plugins:list",
      tag: WS_METHODS.pluginsList,
    }),
    call: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:call",
      tag: WS_METHODS.pluginsCall,
    }),
  };
}
