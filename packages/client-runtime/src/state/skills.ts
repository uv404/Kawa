import { WS_METHODS, type EnvironmentId, type SkillListInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type * as Persistence from "../platform/persistence.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

export function createSkillEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const list = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:skills:list",
    tag: WS_METHODS.providerSkillsList,
  });

  const refresh = (
    target: { readonly environmentId: EnvironmentId; readonly input: SkillListInput },
    registry: AtomRegistry.AtomRegistry,
  ) =>
    Effect.sync(() =>
      registry.refresh(
        list({
          environmentId: target.environmentId,
          input: target.input.projectId === undefined ? {} : { projectId: target.input.projectId },
        }),
      ),
    );

  return {
    list,
    read: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:skills:read",
      tag: WS_METHODS.providerSkillsRead,
    }),
    save: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:skills:save",
      tag: WS_METHODS.providerSkillsSave,
      onSettled: refresh,
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:skills:set-enabled",
      tag: WS_METHODS.providerSkillsSetEnabled,
      onSettled: refresh,
    }),
  };
}
