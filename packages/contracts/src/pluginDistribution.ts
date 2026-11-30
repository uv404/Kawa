import * as Schema from "effect/Schema";

/** A plugin zip's size cap, before base64; a plugin without `node_modules` is far smaller. */
export const PLUGIN_ZIP_MAX_BYTES = 20 * 1024 * 1024;

export const PluginExportInput = Schema.Struct({ pluginId: Schema.String });
export type PluginExportInput = typeof PluginExportInput.Type;

export const PluginExportResult = Schema.Struct({
  fileName: Schema.String,
  zipBase64: Schema.String,
});
export type PluginExportResult = typeof PluginExportResult.Type;

export const PluginImportInput = Schema.Struct({
  zipBase64: Schema.String.check(Schema.isMaxLength(Math.ceil(PLUGIN_ZIP_MAX_BYTES / 3) * 4)),
  /** Replace a kept plugin with the same id; without it, import refuses with `already-exists`. */
  overwrite: Schema.optionalKey(Schema.Boolean),
});
export type PluginImportInput = typeof PluginImportInput.Type;

export const PluginInstallResult = Schema.Struct({
  pluginId: Schema.String,
  /** Connectors plugin.json names that this machine does not have; each can be added from the plugin's copy. */
  missingConnectors: Schema.Array(Schema.String),
  /** npm's output when installing dependencies failed; also shown as the plugin's error. */
  npmError: Schema.optionalKey(Schema.String),
});
export type PluginInstallResult = typeof PluginInstallResult.Type;

export const PluginAddConnectorInput = Schema.Struct({
  pluginId: Schema.String,
  connectorId: Schema.String,
});
export type PluginAddConnectorInput = typeof PluginAddConnectorInput.Type;

export const PluginDistributionErrorReason = Schema.Literals([
  "not-found",
  "already-exists",
  "invalid-package",
  "write-failed",
  "no-connector-copy",
  "no-marketplace",
  "marketplace-unreachable",
  "same-version",
  "git-failed",
]);
export type PluginDistributionErrorReason = typeof PluginDistributionErrorReason.Type;

export class PluginDistributionError extends Schema.TaggedError<PluginDistributionError>()(
  "PluginDistributionError",
  {
    pluginId: Schema.String,
    reason: PluginDistributionErrorReason,
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    const summary = {
      "not-found": "Plugin not found",
      "already-exists": "A plugin with this id is already installed",
      "invalid-package": "Not a plugin",
      "write-failed": "Could not save the plugin",
      "no-connector-copy": "The plugin carries no copy of this connector",
      "no-marketplace":
        "No marketplace is set. Set one in the Plugins tab or with `t3 plugin marketplace set <url>`",
      "marketplace-unreachable": "Could not reach the marketplace (installed plugins keep working)",
      "same-version": "This version is already on the marketplace. Raise version in plugin.json",
      "git-failed": "git failed",
    }[this.reason];
    return `${this.pluginId}: ${summary}${this.detail ? `: ${this.detail}` : ""}`;
  }
}

/** A plugin on the marketplace's main branch. */
export const PluginMarketplaceEntry = Schema.Struct({
  id: Schema.String,
  description: Schema.String,
  /** From its plugin.json on main; missing when that cannot be read. */
  version: Schema.optionalKey(Schema.String),
});
export type PluginMarketplaceEntry = typeof PluginMarketplaceEntry.Type;

/** An installed marketplace plugin whose version differs from main's. */
export const PluginMarketplaceUpdate = Schema.Struct({
  installed: Schema.String,
  available: Schema.String,
  /** Main has an older version: the newer one was reverted there. */
  rollback: Schema.Boolean,
});
export type PluginMarketplaceUpdate = typeof PluginMarketplaceUpdate.Type;

export const PluginMarketplaceStatus = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  /** ISO time of the last check that reached the marketplace. */
  checkedAt: Schema.optionalKey(Schema.String),
  /** Why the last check failed. Installed plugins keep working; the lists are from the last good check. */
  error: Schema.optionalKey(Schema.String),
  plugins: Schema.Array(PluginMarketplaceEntry),
  /** Ids of installed plugins that came from the marketplace. */
  installed: Schema.Array(Schema.String),
  updates: Schema.Record(Schema.String, PluginMarketplaceUpdate),
});
export type PluginMarketplaceStatus = typeof PluginMarketplaceStatus.Type;

export const PluginMarketplaceAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("status") }),
  /** Fetches main now instead of waiting for the next periodic check. */
  Schema.Struct({ action: Schema.Literal("check") }),
  Schema.Struct({ action: Schema.Literal("set"), url: Schema.NullOr(Schema.String) }),
  Schema.Struct({
    action: Schema.Literal("install"),
    pluginId: Schema.String,
    overwrite: Schema.optionalKey(Schema.Boolean),
  }),
  /** Without a pluginId, every installed marketplace plugin whose version differs from main. */
  Schema.Struct({ action: Schema.Literal("update"), pluginId: Schema.optionalKey(Schema.String) }),
  Schema.Struct({ action: Schema.Literal("publish"), pluginId: Schema.String }),
]);
export type PluginMarketplaceAction = typeof PluginMarketplaceAction.Type;

export const PluginPublishResult = Schema.Struct({
  branch: Schema.String,
  version: Schema.String,
  mergeRequestOpened: Schema.Boolean,
  /** GitLab's page to open the merge request by hand, when Tonicode could not open it. */
  createMergeRequestUrl: Schema.optionalKey(Schema.String),
  /** Why opening the merge request failed. */
  mergeRequestError: Schema.optionalKey(Schema.String),
});
export type PluginPublishResult = typeof PluginPublishResult.Type;

export const PluginMarketplaceResult = Schema.Struct({
  status: PluginMarketplaceStatus,
  installed: Schema.optionalKey(Schema.Array(PluginInstallResult)),
  published: Schema.optionalKey(PluginPublishResult),
});
export type PluginMarketplaceResult = typeof PluginMarketplaceResult.Type;
