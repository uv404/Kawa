import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/** Connector status arrives on each plugin in the plugin list; this only saves or deletes credentials. */
export function createConnectorEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    set: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:connectors:set",
      tag: WS_METHODS.connectorsSet,
    }),
  };
}
