import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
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

/** A plugin id, or a draft's key `<id>@<threadId>` (see `draftPluginKey`). */
const PluginKey = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:@[A-Za-z0-9_~-]+)?$/, {
    message: 'Expected a plugin id such as "quota-meter", or a draft\'s pluginId from plugin_draft',
  }),
);

export const PluginPreviewInput = Schema.Struct({
  pluginId: PluginKey,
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

/** An agent tool, exposed to agents as `<pluginId>__<name>` and handled by the server method `name`. */
export const PluginAgentTool = Schema.Struct({
  name: Schema.String.check(
    Schema.isPattern(/^[a-z][a-z0-9_]{0,39}$/, {
      message: 'Expected a snake_case name of up to 40 characters, such as "add_card"',
    }),
  ),
  /** One line, as short as an MCP tool's. */
  description: TrimmedNonEmptyString,
  /** JSON Schema of the tool's input object. */
  input: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});
export type PluginAgentTool = typeof PluginAgentTool.Type;

/** One field of a plugin's section in the Plugins tab; server code reads it with `api.settings()`. */
export const PluginSetting = Schema.Struct({
  key: Schema.String.check(
    Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/, {
      message: 'Expected a key of letters, digits and "_", such as "teamName"',
    }),
  ),
  title: TrimmedNonEmptyString,
  description: Schema.optionalKey(Schema.String),
  type: Schema.Literals(["text", "number", "boolean", "select"]),
  /** The choices of a `select`. */
  options: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  /** The value until the user saves one; `null` when omitted. */
  default: Schema.optionalKey(Schema.Unknown),
});
export type PluginSetting = typeof PluginSetting.Type;

/** Renders the plugin's own agent tool's calls in chat with one of its views. */
const PluginToolCallDisplay = Schema.Struct({
  /** An `agentTools` name. */
  tool: TrimmedNonEmptyString,
  /** A `views` id; the view gets `input` = `{ input, output, status }` of the call. */
  view: KebabCaseId,
});

/** Renders fenced code blocks of these languages in assistant messages with one of its views. */
const PluginCodeFenceRenderer = Schema.Struct({
  /** Fence info strings such as `mermaid`, matched without case. */
  languages: Schema.Array(TrimmedNonEmptyString),
  /**
   * A `views` id; the view gets `input` = `{ code, language, status }`, where status is
   * `streaming`, `closed`, or `unclosed` (the reply ended before the fence did).
   */
  view: KebabCaseId,
});

/** Renders the forms its server code asks for with `api.ui.requestInput({ rendererId, … })`. */
const PluginPendingInteraction = Schema.Struct({
  /** The `rendererId` server code passes. */
  renderer: KebabCaseId,
  /** A `views` id; the view gets `input` = the interaction and `submit(value)`, `cancel()`. */
  view: KebabCaseId,
});

/** A file inside the plugin folder: never a URL, an absolute path or `..`, so nothing loads from the network. */
const PluginFilePath = TrimmedNonEmptyString.check(
  Schema.makeFilter(
    (value) =>
      !/^[a-z][a-z0-9+.-]*:/i.test(value) &&
      !/^[\\/]/.test(value) &&
      !value.split(/[\\/]/).includes(".."),
    { message: 'Expected a file inside the plugin folder, such as "brand/logo.svg", not a URL' },
  ),
);

export const PluginBrandFont = Schema.Struct({
  /** The CSS font family the brand's text uses. */
  family: TrimmedNonEmptyString,
  /** A .woff2, .woff, .ttf or .otf file inside the plugin folder. */
  file: PluginFilePath,
  weight: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))),
  style: Schema.optionalKey(Schema.Literals(["normal", "italic"])),
});
export type PluginBrandFont = typeof PluginBrandFont.Type;

const PluginBrandNoun = Schema.Struct({
  one: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
  other: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
  zero: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
  two: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
  few: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
  many: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
});

const PluginBrandVocabularyTerms = Schema.Struct({
  agent: Schema.optionalKey(PluginBrandNoun),
  subagent: Schema.optionalKey(PluginBrandNoun),
  project: Schema.optionalKey(PluginBrandNoun),
  thread: Schema.optionalKey(PluginBrandNoun),
  worktree: Schema.optionalKey(PluginBrandNoun),
  merge: Schema.optionalKey(PluginBrandNoun),
  "status.running": Schema.optionalKey(TrimmedNonEmptyString),
  "status.waiting": Schema.optionalKey(TrimmedNonEmptyString),
  "status.failed": Schema.optionalKey(TrimmedNonEmptyString),
  "status.done": Schema.optionalKey(TrimmedNonEmptyString),
  "emptyState.title": Schema.optionalKey(TrimmedNonEmptyString),
  "emptyState.body": Schema.optionalKey(TrimmedNonEmptyString),
  "composer.placeholder": Schema.optionalKey(TrimmedNonEmptyString),
});

const PluginBrandVocabulary = Schema.Struct({
  ...PluginBrandVocabularyTerms.fields,
  locales: Schema.optionalKey(Schema.Record(Schema.String, PluginBrandVocabularyTerms)),
});

/**
 * Replaces the app's in-window name, logo, favicon, default theme and fonts while it is the
 * device's active brand. Every asset is a local file, for airgapped machines.
 */
export const PluginBrand = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(32)),
  /** An SVG file. */
  logo: PluginFilePath,
  /** The browser tab icon; the logo when omitted. */
  favicon: Schema.optionalKey(PluginFilePath),
  /** A theme file in the format Settings imports and `t3_theme_set` publishes, with light and dark. */
  theme: PluginFilePath,
  /** More theme files the brand offers beside its default `theme`, each picked like any theme. */
  themes: Schema.optionalKey(Schema.Array(PluginFilePath)),
  fonts: Schema.optionalKey(Schema.Array(PluginBrandFont)),
  vocabulary: Schema.optionalKey(PluginBrandVocabulary),
});
export type PluginBrand = typeof PluginBrand.Type;

/** A brand file as served and checked: `/` separators, no leading `./`. */
export const pluginBrandFilePath = (file: string) =>
  file.replaceAll("\\", "/").replace(/^\.\//, "");

/** Files a brand names, relative to the plugin folder; only these are served as brand files. */
export function pluginBrandFiles(brand: PluginBrand): ReadonlyArray<string> {
  return [
    brand.logo,
    ...(brand.favicon === undefined ? [] : [brand.favicon]),
    brand.theme,
    ...(brand.themes ?? []),
    ...(brand.fonts ?? []).map((font) => font.file),
  ].map(pluginBrandFilePath);
}

/**
 * The theme id of one of a brand's extra `themes`: the plugin id and the file's name, so a
 * device's pick survives reordering. `plugin_check` rejects ids the theme system would refuse.
 */
export function pluginBrandThemeId(pluginId: string, file: string): string {
  const stem = (pluginBrandFilePath(file).split("/").at(-1) ?? "").replace(/\.[^.]*$/, "");
  const slug = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${pluginId}-${slug}`;
}

export const pluginBrandFileUrl = (pluginId: string, file: string) =>
  `/api/plugins/${pluginId}/brand/${pluginBrandFilePath(file).split("/").map(encodeURIComponent).join("/")}`;

/** A kept plugin's brand as clients load it: its files are fetched from the brand file route. */
export const PluginBrandInfo = Schema.Struct({
  name: Schema.String,
  logoUrl: Schema.String,
  faviconUrl: Schema.String,
  themeUrl: Schema.String,
  vocabulary: Schema.optionalKey(PluginBrandVocabulary),
  /** The brand's extra themes; optional so clients still read lists from older servers. */
  themes: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.String, url: Schema.String })),
  ),
  fonts: Schema.Array(
    Schema.Struct({
      family: Schema.String,
      url: Schema.String,
      weight: PluginBrandFont.fields.weight,
      style: PluginBrandFont.fields.style,
    }),
  ),
});
export type PluginBrandInfo = typeof PluginBrandInfo.Type;

export const PluginEventName = Schema.Literals([
  "thread.created",
  "thread.deleted",
  "turn.finished",
]);
export type PluginEventName = typeof PluginEventName.Type;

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
  /** Events the server code handles with `api.on`; the host starts it to deliver one when it is not running. */
  events: Schema.optionalKey(Schema.Array(PluginEventName)),
  /** Names of servers in the shared MCP server list whose tools this plugin's server code calls. */
  mcpServers: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  toolCallDisplays: Schema.optionalKey(Schema.Array(PluginToolCallDisplay)),
  codeFenceRenderers: Schema.optionalKey(Schema.Array(PluginCodeFenceRenderer)),
  pendingInteractions: Schema.optionalKey(Schema.Array(PluginPendingInteraction)),
  /**
   * Workflow files in the plugin folder, such as `workflows/review.ts`, run by the workflow engine
   * as `<id>/<name>` while the plugin is on. Server code starts them with `api.workflows`.
   */
  workflows: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  settings: Schema.optionalKey(
    Schema.Array(PluginSetting).check(
      Schema.makeFilter((fields) => new Set(fields.map((f) => f.key)).size === fields.length, {
        message: "Setting keys must be unique",
      }),
    ),
  ),
  /** A view shown in the plugin's settings section, below its `settings` fields. */
  settingsView: Schema.optionalKey(KebabCaseId),
  /**
   * Claude Code skills the plugin needs: its own, shipped in `skills/<name>/SKILL.md` and named
   * `<id>-…`, or a connector's as `connector-<id>`. The Plugins tab offers to install a missing one.
   */
  skills: Schema.optionalKey(Schema.Array(KebabCaseId)),
  /** Each action calls the server method with the same id. */
  commandPaletteActions: Schema.optionalKey(
    Schema.Array(PluginCommandPaletteAction).check(
      Schema.makeFilter(
        (actions) => new Set(actions.map((action) => action.id)).size === actions.length,
        { message: "Command palette action ids must be unique" },
      ),
    ),
  ),
  agentTools: Schema.optionalKey(
    Schema.Array(PluginAgentTool).check(
      Schema.makeFilter((tools) => new Set(tools.map((tool) => tool.name)).size === tools.length, {
        message: "Agent tool names must be unique",
      }),
    ),
  ),
  brand: Schema.optionalKey(PluginBrand),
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
  /** The chat input a view was pinned with, by view id; it gets that input wherever it shows. */
  viewInputs: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});
export type PluginInstallRecord = typeof PluginInstallRecord.Type;

/**
 * A plugin folder as the server found it; `error` is set when it failed to load or its server code
 * failed. `revision` changes whenever the plugin's source does, so clients reload its views.
 */
export const PluginInfo = Schema.Struct({
  /** The plugin id, or for a draft its key `<id>@<threadId>` (see `draftPluginKey`). */
  id: Schema.String,
  /** Set on a draft: the thread that owns it, the only one its views and agent tools show in. */
  draftThreadId: Schema.optionalKey(ThreadId),
  revision: Schema.String,
  /** The plugin's folder on the server, which Fix with agent hands to the agent. */
  folder: Schema.optionalKey(Schema.String),
  manifest: Schema.optional(PluginManifest),
  error: Schema.optional(Schema.String),
  /** Turned off in the Plugins tab: listed, but none of its views or server code run. */
  disabled: Schema.optional(Schema.Boolean),
  disabledIn: Schema.optionalKey(Schema.Array(ProjectId)),
  viewPlacements: PluginInstallRecord.fields.viewPlacements,
  viewInputs: PluginInstallRecord.fields.viewInputs,
  /** Status of each connector the manifest names, so views and Settings show Connect. */
  connectors: Schema.optionalKey(Schema.Array(ConnectorInfo)),
  /** Skills from `skills` that Claude Code does not have; `shipped` ones can be installed. */
  missingSkills: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, shipped: Schema.Boolean })),
  ),
  /** Safe mode is on: no plugin code runs, whatever `disabled` (the saved choice) says. */
  safeMode: Schema.optionalKey(Schema.Boolean),
  /** A kept plugin's `brand` whose files all check out; clients pick the active one. */
  brand: Schema.optionalKey(PluginBrandInfo),
});
export type PluginInfo = typeof PluginInfo.Type;

/**
 * A draft lives in `plugins/.drafts/<thread>/<id>/` and is addressed as `<id>@<thread>`, so a draft
 * copy of a kept plugin never shares the kept plugin's id, worker, build cache or storage. `<thread>`
 * is the thread id with `:` (as in `mcp:…` ids) written `~`, which Windows folder names allow.
 */
export const draftPluginKey = (pluginId: string, threadId: string) =>
  `${pluginId}@${threadId.replaceAll(":", "~")}`;

export function parseDraftPluginKey(
  key: string,
): { readonly pluginId: string; readonly threadId: string } | undefined {
  const at = key.indexOf("@");
  return at === -1
    ? undefined
    : { pluginId: key.slice(0, at), threadId: key.slice(at + 1).replaceAll("~", ":") };
}

/** Kept plugins show everywhere; a draft only in the thread that owns it. */
export function isPluginVisibleInThread(
  plugin: Pick<PluginInfo, "draftThreadId">,
  threadId: string | null | undefined,
): boolean {
  return plugin.draftThreadId === undefined || plugin.draftThreadId === threadId;
}

export const PluginDraftInput = Schema.Struct({ pluginId: Schema.String });
export type PluginDraftInput = typeof PluginDraftInput.Type;

export const PluginKeepDraftInput = Schema.Struct({
  pluginId: Schema.String,
  /** Replace a kept plugin with the same id; without it, Keep refuses with `already-exists`. */
  overwrite: Schema.optionalKey(Schema.Boolean),
});
export type PluginKeepDraftInput = typeof PluginKeepDraftInput.Type;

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
  plugin: Pick<PluginInfo, "disabled" | "disabledIn" | "safeMode">,
  projectId?: ProjectId | null,
): boolean {
  return (
    !plugin.disabled &&
    !plugin.safeMode &&
    (projectId == null || !plugin.disabledIn?.includes(projectId))
  );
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

/** Safe mode turns every plugin off on this server until it is turned off or the server restarts. */
export const PluginSetSafeModeInput = Schema.Struct({ enabled: Schema.Boolean });
export type PluginSetSafeModeInput = typeof PluginSetSafeModeInput.Type;

export const PluginSetProjectEnabledInput = PluginSetEnabledInput.mapFields((fields) => ({
  ...fields,
  projectId: ProjectId,
}));
export type PluginSetProjectEnabledInput = typeof PluginSetProjectEnabledInput.Type;

export const PluginSetViewPlacementsInput = Schema.Struct({
  pluginId: Schema.String,
  viewId: Schema.String,
  placements: Schema.NonEmptyArray(PluginViewPlacement),
  /** A pin from chat saves the view's chat input with it, at most `PLUGIN_SHOW_MAX_INPUT_BYTES` as JSON. */
  input: Schema.optionalKey(Schema.Unknown),
});
export type PluginSetViewPlacementsInput = typeof PluginSetViewPlacementsInput.Type;

export const PluginSettingsInput = Schema.Struct({ pluginId: Schema.String });
export type PluginSettingsInput = typeof PluginSettingsInput.Type;

/** Each declared setting's saved value, or its default. */
export const PluginSettingsValues = Schema.Record(Schema.String, Schema.Unknown);
export type PluginSettingsValues = typeof PluginSettingsValues.Type;

export const PluginSetSettingInput = Schema.Struct({
  pluginId: Schema.String,
  key: Schema.String,
  value: Schema.Unknown,
});
export type PluginSetSettingInput = typeof PluginSetSettingInput.Type;

/** Copies a skill the plugin ships into the server's Claude home, never into a project. */
export const PluginInstallSkillInput = Schema.Struct({
  pluginId: Schema.String,
  skill: Schema.String,
});
export type PluginInstallSkillInput = typeof PluginInstallSkillInput.Type;

export const PluginDeleteInput = Schema.Struct({ pluginId: Schema.String });
export type PluginDeleteInput = typeof PluginDeleteInput.Type;

/** A push channel of one plugin; its server code publishes with `api.publish(channel, value)`. */
export const PluginChannelInput = Schema.Struct({
  pluginId: Schema.String,
  channel: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type PluginChannelInput = typeof PluginChannelInput.Type;

/** A form plugin server code waits on, shown in its thread until answered, cancelled or expired. */
export const PluginInteraction = Schema.Struct({
  id: Schema.String,
  pluginId: Schema.String,
  threadId: ThreadId,
  rendererId: Schema.String,
  title: Schema.String,
  payload: Schema.Unknown,
  /** Epoch milliseconds; the plugin gets `timedOut` after it. */
  expiresAt: Schema.Number,
});
export type PluginInteraction = typeof PluginInteraction.Type;

export const PluginInteractionsInput = Schema.Struct({ threadId: ThreadId });
export type PluginInteractionsInput = typeof PluginInteractionsInput.Type;

export const PluginRespondInteractionInput = Schema.Union([
  Schema.Struct({ id: Schema.String, action: Schema.Literal("submit"), value: Schema.Unknown }),
  Schema.Struct({ id: Schema.String, action: Schema.Literal("cancel") }),
]);
export type PluginRespondInteractionInput = typeof PluginRespondInteractionInput.Type;

export const PluginErrorReason = Schema.Literals([
  "not-found",
  "disabled",
  "write-failed",
  "invalid-manifest",
  "build-failed",
  "no-server",
  "server-failed",
  "timeout",
  "invalid-input",
  "already-exists",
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
      "invalid-input": "Invalid input",
      "already-exists": "A kept plugin with this id already exists",
    }[this.reason];
    return `${this.pluginId}: ${summary}${this.detail ? `: ${this.detail}` : ""}`;
  }
}
