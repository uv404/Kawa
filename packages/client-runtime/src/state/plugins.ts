import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createPluginEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Every plugin with its status, pushed again on each edit, failure or recovery. */
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:plugins:list",
      tag: WS_METHODS.pluginsSubscribe,
    }),
    call: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:call",
      tag: WS_METHODS.pluginsCall,
    }),
  };
}
