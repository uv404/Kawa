import { WS_METHODS, type ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type * as Persistence from "../platform/persistence.ts";

/**
 * Claude Code's MCP servers on one environment, per project: the list, its health check, and
 * edits. Every edit refreshes the list it changed.
 */
export function createMcpServerEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const commandScheduler = createAtomCommandScheduler();
  const servers = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:mcp-servers:list",
    tag: WS_METHODS.providerMcpServersList,
  });
  // Both edit the same files, so one environment's edits run in order.
  const serialPerEnvironment = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  const listInput = (input: { readonly projectId?: ProjectId }) =>
    input.projectId ? { projectId: input.projectId } : {};
  return {
    servers,
    /** Claude Code's health check plus a tool listing; both start stdio servers, so only on request. */
    status: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:mcp-servers:status",
      tag: WS_METHODS.providerMcpServersStatus,
      // The check also refreshes each server's cached tools, which the list carries.
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(
            servers({ environmentId: target.environmentId, input: listInput(target.input) }),
          ),
        ),
    }),
    upsert: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:mcp-servers:upsert",
      tag: WS_METHODS.providerMcpServersUpsert,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(
            servers({ environmentId: target.environmentId, input: listInput(target.input) }),
          ),
        ),
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:mcp-servers:remove",
      tag: WS_METHODS.providerMcpServersRemove,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(
            servers({ environmentId: target.environmentId, input: listInput(target.input) }),
          ),
        ),
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:mcp-servers:set-enabled",
      tag: WS_METHODS.providerMcpServersSetEnabled,
      scheduler: commandScheduler,
      concurrency: serialPerEnvironment,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(
            servers({ environmentId: target.environmentId, input: listInput(target.input) }),
          ),
        ),
    }),
  };
}
