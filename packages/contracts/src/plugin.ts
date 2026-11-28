import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const PLUGIN_MANIFEST_FILE_NAME = "plugin.json";

const KebabCaseId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'Expected a kebab-case id such as "quota-meter"',
  }),
);

export const PluginViewPlacement = Schema.Literals([
  "chat",
  "side-panel",
  "page",
  "home-widget",
  "status-item",
]);
export type PluginViewPlacement = typeof PluginViewPlacement.Type;

export const PluginView = Schema.Struct({
  id: KebabCaseId,
  title: TrimmedNonEmptyString,
  /** A lucide icon name. */
  icon: TrimmedNonEmptyString,
  /** Path of the view's TSX module, relative to the plugin folder. */
  entry: TrimmedNonEmptyString,
  placements: Schema.NonEmptyArray(PluginViewPlacement),
});
export type PluginView = typeof PluginView.Type;

export const PluginManifest = Schema.Struct({
  /** Must equal the plugin's folder name. */
  id: KebabCaseId,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  version: Schema.String.check(
    Schema.isPattern(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/, {
      message: 'Expected a semver version such as "1.0.0"',
    }),
  ),
  /** Path of the server entry, relative to the plugin folder. Default-exports `(api) => methods`. */
  server: Schema.optionalKey(TrimmedNonEmptyString),
  views: Schema.optionalKey(Schema.Array(PluginView)),
});
export type PluginManifest = typeof PluginManifest.Type;

export const PluginManifestFromJson = Schema.fromJsonString(PluginManifest);

/**
 * A plugin folder as the server found it; `error` is set when it failed to load or its server code
 * failed. `revision` changes whenever the plugin's source does, so clients reload its views.
 */
export const PluginInfo = Schema.Struct({
  id: Schema.String,
  revision: Schema.String,
  manifest: Schema.optional(PluginManifest),
  error: Schema.optional(Schema.String),
});
export type PluginInfo = typeof PluginInfo.Type;

/** Bytes each plugin folder takes on disk, `node_modules` included and the build cache not, keyed by id. */
export const PluginDiskUse = Schema.Record(Schema.String, Schema.Number);
export type PluginDiskUse = typeof PluginDiskUse.Type;

export const PluginCallInput = Schema.Struct({
  pluginId: Schema.String,
  method: TrimmedNonEmptyString,
  input: Schema.optional(Schema.Unknown),
});
export type PluginCallInput = typeof PluginCallInput.Type;

export const PluginErrorReason = Schema.Literals([
  "not-found",
  "invalid-manifest",
  "build-failed",
  "no-server",
  "server-failed",
  "timeout",
]);
export type PluginErrorReason = typeof PluginErrorReason.Type;

// `detail` carries the plugin author's own text (validation issue, build or thrown error), capped
// by the server: showing it is how a broken plugin gets fixed.
export class PluginError extends Schema.TaggedError<PluginError>()("PluginError", {
  pluginId: Schema.String,
  reason: PluginErrorReason,
  detail: Schema.optional(Schema.String),
}) {
  override get message(): string {
    const summary = {
      "not-found": "Plugin not found",
      "invalid-manifest": "Invalid plugin.json",
      "build-failed": "Plugin build failed",
      "no-server": "Plugin has no server code",
      "server-failed": "Plugin server code failed",
      timeout: "Plugin server code did not answer in time and was stopped",
    }[this.reason];
    return `${this.pluginId}: ${summary}${this.detail ? `: ${this.detail}` : ""}`;
  }
}
