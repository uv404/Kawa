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
    }[this.reason];
    return `${this.pluginId}: ${summary}${this.detail ? `: ${this.detail}` : ""}`;
  }
}
