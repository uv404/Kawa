import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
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
    /** Measured on request (it walks node_modules), never pushed with the list. */
    diskUse: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:plugins:disk-use",
      tag: WS_METHODS.pluginsDiskUse,
    }),
    /** A view's push channel; dropped as soon as no view shows it, so nothing is sent unseen. */
    channel: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:plugins:channel",
      tag: WS_METHODS.pluginsChannel,
      idleTtlMs: 0,
    }),
    /** Forms plugin server code waits on in a thread; the server holds them across reconnects. */
    interactions: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:plugins:interactions",
      tag: WS_METHODS.pluginsInteractions,
    }),
    respondInteraction: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:respond-interaction",
      tag: WS_METHODS.pluginsRespondInteraction,
    }),
    call: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:call",
      tag: WS_METHODS.pluginsCall,
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:set-enabled",
      tag: WS_METHODS.pluginsSetEnabled,
    }),
    setSafeMode: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:set-safe-mode",
      tag: WS_METHODS.pluginsSetSafeMode,
    }),
    /** Each declared setting's value; read again after a save. */
    settings: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:plugins:settings",
      tag: WS_METHODS.pluginsSettings,
    }),
    setSetting: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:set-setting",
      tag: WS_METHODS.pluginsSetSetting,
    }),
    installSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:install-skill",
      tag: WS_METHODS.pluginsInstallSkill,
    }),
    setProjectEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:set-project-enabled",
      tag: WS_METHODS.pluginsSetProjectEnabled,
    }),
    setViewPlacements: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:set-view-placements",
      tag: WS_METHODS.pluginsSetViewPlacements,
    }),
    delete: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:delete",
      tag: WS_METHODS.pluginsDelete,
    }),
    keepDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:keep-draft",
      tag: WS_METHODS.pluginsKeepDraft,
    }),
    discardDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:discard-draft",
      tag: WS_METHODS.pluginsDiscardDraft,
    }),
    removeOldDrafts: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:remove-old-drafts",
      tag: WS_METHODS.pluginsRemoveOldDrafts,
    }),
    exportZip: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:export",
      tag: WS_METHODS.pluginsExport,
    }),
    importZip: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:import",
      tag: WS_METHODS.pluginsImport,
    }),
    /** Marketplace status, pushed after each check, install, update or publish. */
    marketplace: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:plugins:marketplace",
      tag: WS_METHODS.pluginsMarketplace,
    }),
    marketplaceAction: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:marketplace-action",
      tag: WS_METHODS.pluginsMarketplaceAction,
    }),
    addConnector: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:plugins:add-connector",
      tag: WS_METHODS.pluginsAddConnector,
    }),
  };
}
