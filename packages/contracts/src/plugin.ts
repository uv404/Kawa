import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ConnectorInfo } from "./connector.ts";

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

export const PLUGIN_PREVIEW_PATH = "/plugin-preview";

const PreviewDimension = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2048 }));

export const PluginPreviewInput = Schema.Struct({
  pluginId: KebabCaseId,
  viewId: KebabCaseId,
  placement: PluginViewPlacement,
  width: PreviewDimension,
  height: PreviewDimension,
  appearance: Schema.optionalKey(Schema.Literals(["light", "dark"])),
});
export type PluginPreviewInput = typeof PluginPreviewInput.Type;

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

const PluginCommandPaletteAction = Schema.Struct({
  id: KebabCaseId,
  title: TrimmedNonEmptyString,
});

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
  /** Connector ids from `connectors/` this plugin's server code calls. */
  connectors: Schema.optionalKey(Schema.Array(KebabCaseId)),
  /** Names of servers in the shared MCP server list whose tools this plugin's server code calls. */
  mcpServers: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  /** Each action calls the server method with the same id. */
  commandPaletteActions: Schema.optionalKey(
    Schema.Array(PluginCommandPaletteAction).check(
      Schema.makeFilter(
        (actions) => new Set(actions.map((action) => action.id)).size === actions.length,
        { message: "Command palette action ids must be unique" },
      ),
    ),
  ),
});
export type PluginManifest = typeof PluginManifest.Type;

export const PluginManifestFromJson = Schema.fromJsonString(PluginManifest);

/** This machine's record of a kept plugin, under `plugins.installed` in server settings. A folder with no record is local and on. */
export const PluginInstallRecord = Schema.Struct({
  fromMarketplace: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  disabledIn: Schema.optionalKey(Schema.Array(ProjectId)),
  /** Where the user chose to show each view, by view id; a view not listed shows everywhere it allows. */
  viewPlacements: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Array(PluginViewPlacement)),
  ),
});
export type PluginInstallRecord = typeof PluginInstallRecord.Type;

/**
 * A plugin folder as the server found it; `error` is set when it failed to load or its server code
 * failed. `revision` changes whenever the plugin's source does, so clients reload its views.
 */
export const PluginInfo = Schema.Struct({
  id: Schema.String,
  revision: Schema.String,
  manifest: Schema.optional(PluginManifest),
  error: Schema.optional(Schema.String),
  /** Turned off in the Plugins tab: listed, but none of its views or server code run. */
  disabled: Schema.optional(Schema.Boolean),
  disabledIn: Schema.optionalKey(Schema.Array(ProjectId)),
  viewPlacements: PluginInstallRecord.fields.viewPlacements,
  /** Status of each connector the manifest names, so views and Settings show Connect. */
  connectors: Schema.optionalKey(Schema.Array(ConnectorInfo)),
});
export type PluginInfo = typeof PluginInfo.Type;

/** The placements a view shows in: those it allows, narrowed by the user's choice if any. */
export function pluginViewPlacements(
  plugin: Pick<PluginInfo, "viewPlacements">,
  view: Pick<PluginView, "id" | "placements">,
): ReadonlyArray<PluginViewPlacement> {
  const chosen = plugin.viewPlacements?.[view.id];
  return chosen
    ? view.placements.filter((placement) => chosen.includes(placement))
    : view.placements;
}

export function isPluginEnabledForProject(
  plugin: Pick<PluginInfo, "disabled" | "disabledIn">,
  projectId?: ProjectId | null,
): boolean {
  return !plugin.disabled && (projectId == null || !plugin.disabledIn?.includes(projectId));
}

/** Bytes each plugin folder takes on disk, `node_modules` included and the build cache not, keyed by id. */
export const PluginDiskUse = Schema.Record(Schema.String, Schema.Number);
export type PluginDiskUse = typeof PluginDiskUse.Type;

export const PluginCallInput = Schema.Struct({
  pluginId: Schema.String,
  method: TrimmedNonEmptyString,
  /** A palette action must still be declared by this loaded revision. */
  actionRevision: Schema.optionalKey(TrimmedNonEmptyString),
  input: Schema.optional(Schema.Unknown),
  projectId: Schema.optionalKey(ProjectId),
});
export type PluginCallInput = typeof PluginCallInput.Type;

export const PluginSetEnabledInput = Schema.Struct({
  pluginId: Schema.String,
  enabled: Schema.Boolean,
});
export type PluginSetEnabledInput = typeof PluginSetEnabledInput.Type;

export const PluginSetProjectEnabledInput = PluginSetEnabledInput.mapFields((fields) => ({
  ...fields,
  projectId: ProjectId,
}));
export type PluginSetProjectEnabledInput = typeof PluginSetProjectEnabledInput.Type;

export const PluginSetViewPlacementsInput = Schema.Struct({
  pluginId: Schema.String,
  viewId: Schema.String,
  placements: Schema.NonEmptyArray(PluginViewPlacement),
});
export type PluginSetViewPlacementsInput = typeof PluginSetViewPlacementsInput.Type;

export const PluginDeleteInput = Schema.Struct({ pluginId: Schema.String });
export type PluginDeleteInput = typeof PluginDeleteInput.Type;

/** A push channel of one plugin; its server code publishes with `api.publish(channel, value)`. */
export const PluginChannelInput = Schema.Struct({
  pluginId: Schema.String,
  channel: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type PluginChannelInput = typeof PluginChannelInput.Type;

export const PluginErrorReason = Schema.Literals([
  "not-found",
  "disabled",
  "write-failed",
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
      disabled: "Plugin is turned off",
      "write-failed": "Could not save the change",
      "invalid-manifest": "Invalid plugin.json",
      "build-failed": "Plugin build failed",
      "no-server": "Plugin has no server code",
      "server-failed": "Plugin server code failed",
      timeout: "Plugin server code did not answer in time and was stopped",
    }[this.reason];
    return `${this.pluginId}: ${summary}${this.detail ? `: ${this.detail}` : ""}`;
  }
}
