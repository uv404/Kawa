import {
  EnvironmentThemeFile,
  EnvironmentThemeId,
  environmentThemeFileHasColors,
  type PluginBrand,
  pluginBrandFilePath,
  pluginBrandThemeId,
  type PluginSetting,
} from "@t3tools/contracts";
import { themeCssLoadsRemoteFiles } from "@t3tools/shared/themeCss";
import * as Schema from "effect/Schema";

import { MAX_THEME_FILE_BYTES } from "../environmentTheme.ts";

/** One problem `plugin_check` reports; `where` names the field or file, as the plugin's author does. */
export interface PluginCheckFinding {
  readonly level: "error" | "warning";
  readonly where: string;
  readonly message: string;
}

export interface PluginFolderFile {
  /** Relative to the plugin folder, with `/` separators. */
  readonly relative: string;
  readonly size: number;
}

const MB = 1024 * 1024;
const NODE_MODULES_WARN_BYTES = 5 * MB;
const NODE_MODULES_FAIL_BYTES = 50 * MB;
// Windows' MAX_PATH; a draft copy nests the folder about 50 characters deeper.
const WINDOWS_MAX_PATH = 260;
const PATH_WARN_MARGIN = 60;

const megabytes = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`;

/** What the files in a plugin folder say about it, without building or running it. */
export function folderFindings(input: {
  readonly pluginId: string;
  /** Absolute plugin folder, to measure path lengths as Windows will. */
  readonly folder: string;
  readonly files: ReadonlyArray<PluginFolderFile>;
  /** `package.json` contents, when the plugin has one. */
  readonly packageJson?: string;
  /** plugin.json `skills` and `connectors`, when it loaded. */
  readonly skills?: ReadonlyArray<string>;
  readonly connectors?: ReadonlyArray<string>;
}): ReadonlyArray<PluginCheckFinding> {
  const findings: Array<PluginCheckFinding> = [];
  const { pluginId, files } = input;

  const addons = files.filter(
    (file) => file.relative.startsWith("node_modules/") && file.relative.endsWith(".node"),
  );
  for (const addon of addons) {
    findings.push({
      level: "error",
      where: addon.relative,
      message: "native addon; it will not load on other machines. Use a pure JavaScript package.",
    });
  }

  if (input.packageJson !== undefined) {
    let dependencies: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(input.packageJson) as { dependencies?: Record<string, unknown> };
      dependencies = parsed.dependencies ?? {};
    } catch (error) {
      findings.push({ level: "error", where: "package.json", message: String(error) });
    }
    if (
      Object.keys(dependencies).length > 0 &&
      !files.some((file) => file.relative === "package-lock.json")
    ) {
      findings.push({
        level: "error",
        where: "package-lock.json",
        message: "missing; run npm install so installs can use npm ci.",
      });
    }
  }

  const nodeModulesBytes = files
    .filter((file) => file.relative.startsWith("node_modules/"))
    .reduce((total, file) => total + file.size, 0);
  if (nodeModulesBytes > NODE_MODULES_FAIL_BYTES) {
    findings.push({
      level: "error",
      where: "node_modules",
      message: `${megabytes(nodeModulesBytes)}, over the ${megabytes(NODE_MODULES_FAIL_BYTES)} limit. Remove dependencies.`,
    });
  } else if (nodeModulesBytes > NODE_MODULES_WARN_BYTES) {
    findings.push({
      level: "warning",
      where: "node_modules",
      message: `${megabytes(nodeModulesBytes)}, over ${megabytes(NODE_MODULES_WARN_BYTES)}. Prefer Node built-ins and the shared runtime.`,
    });
  }

  const longest = files.reduce<PluginFolderFile | undefined>(
    (best, file) => (best && best.relative.length >= file.relative.length ? best : file),
    undefined,
  );
  if (longest) {
    const length = input.folder.length + 1 + longest.relative.length;
    if (length >= WINDOWS_MAX_PATH - PATH_WARN_MARGIN) {
      findings.push({
        level: length >= WINDOWS_MAX_PATH ? "error" : "warning",
        where: longest.relative,
        message: `full path is ${length} characters; Windows fails at ${WINDOWS_MAX_PATH}. Use shorter names or fewer nested folders.`,
      });
    }
  }

  const skills = new Set(
    files.flatMap((file) => /^skills\/([^/]+)\/SKILL\.md$/.exec(file.relative)?.[1] ?? []),
  );
  for (const skill of skills) {
    if (skill !== pluginId && !skill.startsWith(`${pluginId}-`)) {
      findings.push({
        level: "error",
        where: `skills/${skill}`,
        message: `skill names must start with the plugin id, such as "${pluginId}-${skill}".`,
      });
    } else if (input.skills !== undefined && !input.skills.includes(skill)) {
      findings.push({
        level: "warning",
        where: `skills/${skill}`,
        message: 'not listed in "skills", so Settings cannot offer to install it.',
      });
    }
  }

  for (const [index, name] of (input.skills ?? []).entries()) {
    const connectorId = /^connector-(.+)$/.exec(name)?.[1];
    if (connectorId !== undefined && !input.connectors?.includes(connectorId)) {
      findings.push({
        level: "error",
        where: `skills[${index}]`,
        message: `add "${connectorId}" to "connectors"; a connector's skill ships with the connector.`,
      });
    } else if (connectorId === undefined && !skills.has(name)) {
      findings.push({
        level: "error",
        where: `skills[${index}]`,
        message: `missing skills/${name}/SKILL.md, so it cannot be installed.`,
      });
    }
  }

  return findings;
}

/** The report the agent reads: one line per finding, errors first, or that there are none. */
export function formatFindings(findings: ReadonlyArray<PluginCheckFinding>): string {
  if (findings.length === 0) return "No errors or warnings.";
  return findings
    .toSorted((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1))
    .map((finding) => `${finding.level} ${finding.where}: ${finding.message}`)
    .join("\n");
}

// Claude Code shows plugin tools as `mcp__t3-code__<pluginId>__<name>`; the API caps tool names at 64.
const MCP_TOOL_PREFIX_LENGTH = "mcp__t3-code__".length;
const TOOL_NAME_MAX_LENGTH = 64;
const TOOL_DESCRIPTION_WARN_LENGTH = 200;
const TOOL_INPUT_WARN_LENGTH = 1_000;

/** Displays for tools or views the plugin does not have; v1 restyles only its own agent tools. */
export function toolCallDisplayFindings(manifest: {
  readonly agentTools?: ReadonlyArray<{ readonly name: string }>;
  readonly views?: ReadonlyArray<{ readonly id: string }>;
  readonly toolCallDisplays?: ReadonlyArray<{ readonly tool: string; readonly view: string }>;
}): ReadonlyArray<PluginCheckFinding> {
  return (manifest.toolCallDisplays ?? []).flatMap((display, index) => [
    ...(manifest.agentTools?.some((tool) => tool.name === display.tool)
      ? []
      : [
          {
            level: "error" as const,
            where: `toolCallDisplays[${index}].tool`,
            message: `"${display.tool}" is not in "agentTools"; a plugin can only restyle its own tools.`,
          },
        ]),
    ...(manifest.views?.some((view) => view.id === display.view)
      ? []
      : [
          {
            level: "error" as const,
            where: `toolCallDisplays[${index}].view`,
            message: `"${display.view}" is not in "views".`,
          },
        ]),
  ]);
}

/** Code fence renderers for views the plugin does not have, or a language it claims twice. */
export function codeFenceRendererFindings(manifest: {
  readonly views?: ReadonlyArray<{ readonly id: string }>;
  readonly codeFenceRenderers?: ReadonlyArray<{
    readonly languages: ReadonlyArray<string>;
    readonly view: string;
  }>;
}): ReadonlyArray<PluginCheckFinding> {
  const seen = new Set<string>();
  return (manifest.codeFenceRenderers ?? []).flatMap((entry, index) => [
    ...(manifest.views?.some((view) => view.id === entry.view)
      ? []
      : [
          {
            level: "error" as const,
            where: `codeFenceRenderers[${index}].view`,
            message: `"${entry.view}" is not in "views".`,
          },
        ]),
    ...entry.languages.flatMap((language, languageIndex) => {
      const key = language.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        return [];
      }
      return [
        {
          level: "error" as const,
          where: `codeFenceRenderers[${index}].languages[${languageIndex}]`,
          message: `"${language}" is listed twice.`,
        },
      ];
    }),
  ]);
}

export function pendingInteractionFindings(manifest: {
  readonly views?: ReadonlyArray<{ readonly id: string }>;
  readonly pendingInteractions?: ReadonlyArray<{
    readonly renderer: string;
    readonly view: string;
  }>;
}): ReadonlyArray<PluginCheckFinding> {
  return (manifest.pendingInteractions ?? []).flatMap((entry, index, all) => [
    ...(manifest.views?.some((view) => view.id === entry.view)
      ? []
      : [
          {
            level: "error" as const,
            where: `pendingInteractions[${index}].view`,
            message: `"${entry.view}" is not in "views".`,
          },
        ]),
    ...(all.findIndex((other) => other.renderer === entry.renderer) === index
      ? []
      : [
          {
            level: "error" as const,
            where: `pendingInteractions[${index}].renderer`,
            message: `"${entry.renderer}" is listed twice.`,
          },
        ]),
  ]);
}

/** A workflow file that is missing, outside the folder, named so the engine skips it, or listed twice by name. */
export function workflowFindings(
  manifest: { readonly workflows?: ReadonlyArray<string> },
  files: ReadonlyArray<{ readonly relative: string }>,
): ReadonlyArray<PluginCheckFinding> {
  const present = new Set(files.map((file) => file.relative));
  const names = new Set<string>();
  return (manifest.workflows ?? []).flatMap((entry, index) => {
    const where = `workflows[${index}]`;
    const parts = entry.split(/[\\/]/).filter((part) => part !== "" && part !== ".");
    const name = parts.at(-1) ?? "";
    const error = (message: string) => [{ level: "error" as const, where, message }];
    if (/^([A-Za-z]:|[\\/])/.test(entry) || parts.includes("..") || name === "") {
      return error("must be a file inside the plugin folder.");
    }
    if (!/^[A-Za-z0-9_][\w.-]*\.(ts|mts|js|mjs)$/.test(name)) {
      return error(
        `"${name}" is skipped by the workflow engine; use letters, digits, dashes, underscores and dots, ending in .ts.`,
      );
    }
    if (names.has(name)) return error(`"${name}" is listed twice; file names must differ.`);
    names.add(name);
    return present.has(parts.join("/")) ? [] : error(`${entry} is not in the plugin folder.`);
  });
}

const isEnvironmentThemeId = Schema.is(EnvironmentThemeId);
const decodeThemeFile = Schema.decodeUnknownExit(Schema.fromJsonString(EnvironmentThemeFile));
const FONT_FILE = /\.(woff2|woff|ttf|otf)$/i;

/** A brand theme file as read for checking: its size, and its text when small enough to read. */
export interface BrandThemeFile {
  readonly size: number;
  readonly text?: string;
}

/**
 * Brand files that are missing or of the wrong kind, and themes that would not load: too big,
 * not a theme file, without colors, or with CSS that fetches from the network.
 */
export function brandFindings(input: {
  readonly pluginId: string;
  readonly brand: PluginBrand;
  /** Brand files that exist, as `pluginBrandFilePath` writes them. */
  readonly present: ReadonlySet<string>;
  /** The theme files that exist, by `pluginBrandFilePath`. */
  readonly themes: ReadonlyMap<string, BrandThemeFile>;
}): ReadonlyArray<PluginCheckFinding> {
  const { brand, present } = input;
  const findings: Array<PluginCheckFinding> = [];
  const error = (where: string, message: string) =>
    findings.push({ level: "error", where, message });
  const extraThemes = (brand.themes ?? []).map(
    (file, index) => [`brand.themes[${index}]`, file] as const,
  );
  const files: ReadonlyArray<readonly [string, string]> = [
    ["brand.logo", brand.logo],
    ...(brand.favicon === undefined ? [] : [["brand.favicon", brand.favicon] as const]),
    ["brand.theme", brand.theme],
    ...extraThemes,
    ...(brand.fonts ?? []).map((font, index) => [`brand.fonts[${index}].file`, font.file] as const),
  ];
  for (const [where, file] of files) {
    if (!present.has(pluginBrandFilePath(file)))
      error(where, `${file} is not in the plugin folder.`);
  }
  if (!/\.svg$/i.test(brand.logo)) error("brand.logo", "must be an SVG file.");
  for (const [index, font] of (brand.fonts ?? []).entries()) {
    if (!FONT_FILE.test(font.file)) {
      error(`brand.fonts[${index}].file`, "must be a .woff2, .woff, .ttf or .otf file.");
    }
  }
  const ids = new Set([input.pluginId]);
  for (const [where, file] of extraThemes) {
    const id = pluginBrandThemeId(input.pluginId, file);
    if (!isEnvironmentThemeId(id)) {
      error(where, `gives the theme id "${id}"; use a short file name of letters and digits.`);
    } else if (ids.has(id)) {
      error(where, `gives the theme id "${id}" twice; theme file names must differ.`);
    }
    ids.add(id);
  }
  for (const [where, file] of [["brand.theme", brand.theme] as const, ...extraThemes]) {
    const theme = input.themes.get(pluginBrandFilePath(file));
    // Extra themes may be one appearance only: a second dark for the brand, say.
    if (theme !== undefined) findings.push(...themeFindings(where, theme, where === "brand.theme"));
  }
  return findings;
}

function themeFindings(
  where: string,
  theme: BrandThemeFile,
  needsBothAppearances: boolean,
): ReadonlyArray<PluginCheckFinding> {
  const error = (message: string): ReadonlyArray<PluginCheckFinding> => [
    { level: "error", where, message },
  ];
  if (theme.size > MAX_THEME_FILE_BYTES) {
    return error(`${theme.size} bytes, over the ${MAX_THEME_FILE_BYTES}-byte theme limit.`);
  }
  const decoded = decodeThemeFile(theme.text ?? "");
  if (decoded._tag === "Failure") {
    return error(`not a theme file: ${String(decoded.cause).slice(0, 500)}`);
  }
  const findings: Array<PluginCheckFinding> = [];
  if (!environmentThemeFileHasColors(decoded.value)) {
    findings.push(...error('has no colors; set "canvas" and "accent", or "colors".'));
  }
  if (decoded.value.css !== undefined && themeCssLoadsRemoteFiles(decoded.value.css)) {
    findings.push(...error("its CSS loads files from the network; airgapped machines cannot."));
  }
  const other = decoded.value.appearance === "light" ? "dark" : "light";
  if (needsBothAppearances && decoded.value.variants?.[other] === undefined) {
    findings.push({
      level: "warning",
      where,
      message: `has no "variants.${other}", so the brand looks the same in ${other} mode.`,
    });
  }
  return findings;
}

const SETTING_TEXT_MAX_LENGTH = 10_000;

/** Why a value cannot be saved for this setting, or undefined when it can. */
export const settingValueProblem = (
  setting: Pick<PluginSetting, "type" | "options">,
  value: unknown,
) => {
  switch (setting.type) {
    case "boolean":
      return typeof value === "boolean" ? undefined : "expected true or false";
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? undefined : "expected a number";
    case "text":
      return typeof value === "string" && value.length <= SETTING_TEXT_MAX_LENGTH
        ? undefined
        : `expected text of up to ${SETTING_TEXT_MAX_LENGTH} characters`;
    case "select":
      return typeof value === "string" && setting.options?.includes(value)
        ? undefined
        : `expected one of ${(setting.options ?? []).join(", ")}`;
  }
};

/** A settings view the plugin does not have, a select without choices, or a default of the wrong type. */
export function settingsFindings(manifest: {
  readonly views?: ReadonlyArray<{ readonly id: string }>;
  readonly settings?: ReadonlyArray<PluginSetting>;
  readonly settingsView?: string;
}): ReadonlyArray<PluginCheckFinding> {
  const findings: Array<PluginCheckFinding> = [];
  if (
    manifest.settingsView !== undefined &&
    !manifest.views?.some((view) => view.id === manifest.settingsView)
  ) {
    findings.push({
      level: "error",
      where: "settingsView",
      message: `"${manifest.settingsView}" is not in "views".`,
    });
  }
  for (const [index, setting] of (manifest.settings ?? []).entries()) {
    if (setting.type === "select" && !setting.options?.length) {
      findings.push({
        level: "error",
        where: `settings[${index}].options`,
        message: "a select needs at least one option.",
      });
    }
    const problem =
      setting.default === undefined ? undefined : settingValueProblem(setting, setting.default);
    if (problem !== undefined) {
      findings.push({
        level: "error",
        where: `settings[${index}].default`,
        message: `${problem}.`,
      });
    }
  }
  return findings;
}

/** Agent tools whose names will not fit, or whose text would bloat every thread's context. */
export function agentToolFindings(
  pluginId: string,
  tools: ReadonlyArray<{
    readonly name: string;
    readonly description: string;
    readonly input?: unknown;
  }>,
): ReadonlyArray<PluginCheckFinding> {
  return tools.flatMap((tool, index): Array<PluginCheckFinding> => {
    const where = `agentTools[${index}]`;
    const findings: Array<PluginCheckFinding> = [];
    const fullLength = MCP_TOOL_PREFIX_LENGTH + pluginId.length + 2 + tool.name.length;
    if (fullLength > TOOL_NAME_MAX_LENGTH) {
      findings.push({
        level: "error",
        where: `${where}.name`,
        message: `the agent sees it as a ${fullLength}-character name; the limit is ${TOOL_NAME_MAX_LENGTH}. Shorten the name.`,
      });
    }
    if (tool.description.length > TOOL_DESCRIPTION_WARN_LENGTH) {
      findings.push({
        level: "warning",
        where: `${where}.description`,
        message: `${tool.description.length} characters; keep it to one line under ${TOOL_DESCRIPTION_WARN_LENGTH}, since every thread carries it.`,
      });
    }
    const inputLength = tool.input === undefined ? 0 : JSON.stringify(tool.input).length;
    if (inputLength > TOOL_INPUT_WARN_LENGTH) {
      findings.push({
        level: "warning",
        where: `${where}.input`,
        message: `schema is ${inputLength} characters; keep it under ${TOOL_INPUT_WARN_LENGTH} with fewer fields and shorter descriptions.`,
      });
    }
    return findings;
  });
}
