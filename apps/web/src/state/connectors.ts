import { createConnectorEnvironmentAtoms } from "@t3tools/client-runtime/state/connectors";
import type { ConnectorInfo, EnvironmentId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { usePluginSnapshot } from "./plugins";

export const connectorEnvironment = createConnectorEnvironmentAtoms(connectionAtomRuntime);

/** Connectors named by the environment's plugins, live with the plugin list; null until it loads. */
// shortcut: a connector no plugin names is not listed; add a connectors RPC when Settings needs it.
export const useConnectors = (
  environmentId: EnvironmentId,
): ReadonlyArray<ConnectorInfo> | null => {
  const plugins = usePluginSnapshot(environmentId);
  if (plugins === null) return null;
  const byId = new Map<string, ConnectorInfo>();
  for (const plugin of plugins) {
    for (const connector of plugin.connectors ?? []) byId.set(connector.id, connector);
  }
  return [...byId.values()].toSorted((a, b) => a.id.localeCompare(b.id));
};
