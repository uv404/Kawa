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
