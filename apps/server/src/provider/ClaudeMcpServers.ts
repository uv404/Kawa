// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest for cache keys.
import * as NodeCrypto from "node:crypto";

import {
  ClaudeSettings,
  McpServerConfigError,
  ProviderDriverKind,
  defaultInstanceIdForDriver,
  type McpServerConnectionStatus,
  type McpServerEntry,
  type McpServerList,
  type McpServerListInput,
  type McpServerRemoveInput,
  type McpServerSetEnabledInput,
  type McpServerScope,
  type McpServerStatusList,
  McpServerTools as McpServerToolsSchema,
  type McpServerTools,
  type McpServerUpsertInput,
  type ProjectId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import * as McpClient from "../mcpClient/McpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { BUILT_IN_DRIVERS } from "./builtInDrivers.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import * as Settings from "../serverSettings.ts";
import { claudeAccountConfigPath } from "./claudeResetCredits.ts";
import { runClaudeCommand } from "./ClaudeProvider.ts";
import { makeClaudeEnvironment } from "./Drivers/ClaudeHome.ts";

type JsonObject = Record<string, unknown>;

type ConfigRead =
  | { readonly kind: "missing" }
  | { readonly kind: "ok"; readonly doc: JsonObject }
  | { readonly kind: "malformed" }
  | { readonly kind: "unreadable"; readonly cause: unknown };

const STATUS_TIMEOUT = "90 seconds";
const MANAGED_KEYS = ["type", "command", "args", "env", "url", "headers"] as const;

/**
 * The MCP server list Claude Code and T3 Code share, kept in Claude Code's own config: user
 * servers in `.claude.json`, local ones in its entry for the project folder, project servers in
 * the project's `.mcp.json`. Writes replace one entry and keep every other key.
 */
export class ClaudeMcpServers extends Context.Service<
  ClaudeMcpServers,
  {
    readonly list: (
      input: McpServerListInput,
    ) => Effect.Effect<McpServerList, McpServerConfigError>;
    readonly status: (
      input: McpServerListInput,
    ) => Effect.Effect<McpServerStatusList, McpServerConfigError>;
    readonly upsert: (
      input: McpServerUpsertInput,
    ) => Effect.Effect<McpServerList, McpServerConfigError>;
    /** Lists each enabled server's tools and caches them; starts stdio servers to do it. */
    readonly refreshTools: (input: McpServerListInput) => Effect.Effect<void, McpServerConfigError>;
    /** Turns a server off or on for one project, as Claude Code's own `/mcp` toggle does. */
    readonly setEnabled: (
      input: McpServerSetEnabledInput,
    ) => Effect.Effect<McpServerList, McpServerConfigError>;
    readonly remove: (
      input: McpServerRemoveInput,
    ) => Effect.Effect<McpServerList, McpServerConfigError>;
    /** How to start the enabled server with this name, or undefined when it is missing or off. */
    readonly launch: (
      name: string,
      input: McpServerListInput,
    ) => Effect.Effect<McpClient.McpServerLaunch | undefined, McpServerConfigError>;
  }
>()("t3/provider/ClaudeMcpServers") {}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringRecordKeys = (value: unknown) => (isObject(value) ? Object.keys(value) : []);

function parseClaudeConfig(contents: string): ConfigRead {
  try {
    const doc: unknown = JSON.parse(contents);
    return isObject(doc) ? { kind: "ok", doc } : { kind: "malformed" };
  } catch {
    return { kind: "malformed" };
  }
}

function toEntry(name: string, config: JsonObject, scope: McpServerScope): McpServerEntry {
  const declared = config.type ?? (typeof config.command === "string" ? "stdio" : undefined);
  const transport =
    declared === "stdio" || declared === "http" || declared === "sse" ? declared : "other";
  return {
    name,
    scope,
    transport,
    ...(typeof config.command === "string" ? { command: config.command } : {}),
    ...(Array.isArray(config.args)
      ? { args: config.args.filter((arg): arg is string => typeof arg === "string") }
      : {}),
    ...(typeof config.url === "string" ? { url: config.url } : {}),
    envKeys: stringRecordKeys(config.env),
    headerKeys: stringRecordKeys(config.headers),
    editable: transport !== "other",
    enabled: true,
  };
}

interface RawServer {
  readonly name: string;
  readonly scope: McpServerScope;
  readonly config: JsonObject;
}

const rawServersOf = (servers: unknown, scope: McpServerScope): RawServer[] =>
  isObject(servers)
    ? Object.entries(servers).flatMap(([name, config]) =>
        isObject(config) ? [{ name, scope, config }] : [],
      )
    : [];

const stringsOf = (value: unknown) =>
  isObject(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      )
    : {};

/** Claude Code expands `${VAR}` and `${VAR:-default}` in server configs. */
const expandEnv = (value: string, env: NodeJS.ProcessEnv) =>
  value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (_match, name: string, fallback: string | undefined) => env[name] ?? fallback ?? "",
  );

function launchFor(
  entry: McpServerEntry,
  config: JsonObject,
  cwd: string | undefined,
  env: NodeJS.ProcessEnv,
): McpClient.McpServerLaunch | undefined {
  const expandAll = (values: Record<string, string>) =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, expandEnv(value, env)]));
  if (entry.transport === "stdio" && entry.command) {
    return {
      transport: "stdio",
      command: expandEnv(entry.command, env),
      args: (entry.args ?? []).map((arg) => expandEnv(arg, env)),
      env: expandAll(stringsOf(config.env)),
      cwd,
    };
  }
  if ((entry.transport === "http" || entry.transport === "sse") && entry.url) {
    return {
      transport: entry.transport,
      url: expandEnv(entry.url, env),
      headers: expandAll(stringsOf(config.headers)),
    };
  }
  return undefined;
}

/** Keyed by everything but env and header values, so a cache file never holds a secret. */
const toolsCacheKey = (entry: McpServerEntry) =>
  NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([
        entry.transport,
        entry.command ?? null,
        entry.args ?? [],
        entry.url ?? null,
        entry.envKeys.toSorted(),
        entry.headerKeys.toSorted(),
      ]),
    )
    .digest("hex");

/** Roughly what the tool list costs in context: its JSON at ~4 characters a token. */
const approxToolTokens = (tools: ReadonlyArray<McpClient.McpToolInfo>) =>
  Math.round(
    tools.reduce(
      (total, tool) =>
        total +
        JSON.stringify({
          name: tool.name,
          description: tool.description,
          input_schema: tool.inputSchema,
        }).length,
      0,
    ) / 4,
  );

const firstLine = (text: string | undefined) => {
  const line = text?.trim().split(/\r?\n/)[0]?.trim();
  return line ? (line.length > 200 ? `${line.slice(0, 199)}…` : line) : undefined;
};

/** Drivers whose agent reads this list; the rest have not added support yet. */
const MCP_SERVER_DRIVERS = new Map(
  BUILT_IN_DRIVERS.filter((driver) => driver.metadata.managesMcpServers === true).map(
    (driver) => [driver.driverKind, driver.metadata.displayName] as const,
  ),
);

const TOOLS_TIMEOUT = "20 seconds";
const TOOLS_CACHE_FILE = "mcp-tools-cache.json";
const decodeToolsCache = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, McpServerToolsSchema),
);

/**
 * Claude keys a project's entry in `.claude.json` by its folder, with `/` separators on Windows.
 * An existing entry for the same folder wins over a new key.
 */
function projectEntryKey(doc: JsonObject, root: string, windows: boolean) {
  const normalize = (value: string) => {
    const slashed = value.replaceAll("\\", "/").replace(/\/+$/, "");
    return windows ? slashed.toLowerCase() : slashed;
  };
  const existing = isObject(doc.projects)
    ? Object.keys(doc.projects).find((candidate) => normalize(candidate) === normalize(root))
    : undefined;
  return existing ?? (windows ? root.replaceAll("\\", "/") : root);
}

function projectEntry(doc: JsonObject, root: string, windows: boolean): JsonObject {
  const entry = isObject(doc.projects)
    ? doc.projects[projectEntryKey(doc, root, windows)]
    : undefined;
  return isObject(entry) ? entry : {};
}

/** What Claude Code's own `/mcp` toggle writes: names off for this project, of any scope. */
const disabledNames = (entry: JsonObject) =>
  Array.isArray(entry.disabledMcpServers)
    ? entry.disabledMcpServers.filter((name): name is string => typeof name === "string")
    : [];

/** Values stay out of every listing and error: a null keeps what the file already holds. */
function resolveValues(next: Readonly<Record<string, string | null>> | undefined, stored: unknown) {
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(next ?? {})) {
    const kept = isObject(stored) && typeof stored[key] === "string" ? stored[key] : undefined;
    const final = value ?? kept;
    if (key.trim() && final !== undefined) resolved[key.trim()] = final;
  }
  return Object.keys(resolved).length > 0 ? resolved : undefined;
}

function buildServerConfig(input: McpServerUpsertInput, previous: unknown): JsonObject {
  const kept = isObject(previous)
    ? Object.fromEntries(
        Object.entries(previous).filter(
          ([key]) => !(MANAGED_KEYS as ReadonlyArray<string>).includes(key),
        ),
      )
    : {};
  if (input.transport === "stdio") {
    const env = resolveValues(input.env, isObject(previous) ? previous.env : undefined);
    return {
      type: "stdio",
      command: input.command?.trim() ?? "",
      args: input.args ?? [],
      ...(env ? { env } : {}),
      ...kept,
    };
  }
  const headers = resolveValues(input.headers, isObject(previous) ? previous.headers : undefined);
  return {
    type: input.transport,
    url: input.url?.trim() ?? "",
    ...(headers ? { headers } : {}),
    ...kept,
  };
}

/** Reads `claude mcp list`: `<name>: <target> - <mark> <status>` per server. */
export function parseClaudeMcpListOutput(
  output: string,
  names: ReadonlyArray<string>,
): Record<string, McpServerConnectionStatus> {
  const statuses: Record<string, McpServerConnectionStatus> = {};
  const lines = output.split(/\r?\n/);
  for (const name of names) {
    const line = lines.find((candidate) => candidate.startsWith(`${name}: `));
    const text = line?.match(/\s-\s\S+\s+(.*)$/)?.[1] ?? "";
    statuses[name] = /^connected/i.test(text)
      ? "connected"
      : /needs auth/i.test(text)
        ? "needs-auth"
        : /^pending/i.test(text)
          ? "pending"
          : /^failed/i.test(text)
            ? "failed"
            : "unknown";
  }
  return statuses;
}

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const encodePrettyJson = Schema.encodeUnknownEffect(fromJsonStringPretty(Schema.Unknown));

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settingsService = yield* Settings.ServerSettingsService;
  const projects = yield* ProjectService.ProjectService;
  const writeLock = yield* Semaphore.make(1);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const mcpClient = yield* McpClient.McpClient;
  const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const toolsCachePath = path.join((yield* ServerConfig.ServerConfig).stateDir, TOOLS_CACHE_FILE);
  const cacheLock = yield* Semaphore.make(1);

  const readFailed = (filePath?: string) => (cause: unknown) =>
    new McpServerConfigError({
      reason: "read_failed",
      ...(filePath ? { path: filePath } : {}),
      cause,
    });

  // shortcut: reads the default Claude instance only; per-instance env and extra instances
  // are ignored until someone runs more than one Claude home.
  const claudeSettings = settingsService.getSettings.pipe(
    Effect.map((settings) => {
      const instance =
        settings.providerInstances[
          defaultInstanceIdForDriver(ProviderDriverKind.make("claudeAgent"))
        ];
      return Option.getOrElse(decodeClaudeSettings(instance?.config ?? {}), () =>
        Option.getOrThrow(decodeClaudeSettings({})),
      );
    }),
    Effect.mapError(readFailed()),
  );

  const resolvePaths = Effect.fn("ClaudeMcpServers.resolvePaths")(
    function* (projectId: ProjectId | undefined) {
      const claude = yield* claudeSettings;
      const environment = yield* makeClaudeEnvironment(claude, process.env);
      const userConfigPath = yield* claudeAccountConfigPath(
        environment.CLAUDE_CONFIG_DIR?.trim() || undefined,
      );
      if (projectId === undefined) return { claude, userConfigPath, projectRoot: undefined };
      const shell = yield* projects.getShell(projectId).pipe(Effect.mapError(readFailed()));
      if (Option.isNone(shell)) {
        return yield* new McpServerConfigError({ reason: "project_not_found" });
      }
      return { claude, userConfigPath, projectRoot: shell.value.workspaceRoot };
    },
    Effect.provideService(Path.Path, path),
  );

  const readConfig = (filePath: string) =>
    fileSystem.readFileString(filePath).pipe(
      Effect.map(parseClaudeConfig),
      Effect.catchTags({
        PlatformError: (error) =>
          Effect.succeed<ConfigRead>(
            error.reason._tag === "NotFound"
              ? { kind: "missing" }
              : { kind: "unreadable", cause: error },
          ),
      }),
    );

  /** Every server Claude Code would load for the project, with its raw config. */
  const collect = Effect.fn("ClaudeMcpServers.collect")(function* (input: McpServerListInput) {
    const { userConfigPath, projectRoot } = yield* resolvePaths(input.projectId);
    const projectConfigPath = projectRoot ? path.join(projectRoot, ".mcp.json") : null;
    const windows = (yield* HostProcess.Platform) === "win32";
    const problems: Array<McpServerList["problems"][number]> = [];
    const raw: RawServer[] = [];
    let disabled = new Set<string>();
    const note = (filePath: string, read: ConfigRead) => {
      if (read.kind === "malformed")
        problems.push({ path: filePath, message: "Claude Code can't parse this file." });
      if (read.kind === "unreadable")
        problems.push({ path: filePath, message: "Could not read this file." });
    };

    const user = yield* readConfig(userConfigPath);
    note(userConfigPath, user);
    if (user.kind === "ok") raw.push(...rawServersOf(user.doc.mcpServers, "user"));
    if (projectConfigPath && projectRoot) {
      const project = yield* readConfig(projectConfigPath);
      note(projectConfigPath, project);
      if (project.kind === "ok") raw.push(...rawServersOf(project.doc.mcpServers, "project"));
      if (user.kind === "ok") {
        const entry = projectEntry(user.doc, projectRoot, windows);
        raw.push(...rawServersOf(entry.mcpServers, "local"));
        disabled = new Set(disabledNames(entry));
      }
    }
    const servers = raw.map((server) => ({
      raw: server,
      entry: {
        ...toEntry(server.name, server.config, server.scope),
        enabled: !disabled.has(server.name),
      },
    }));
    return { servers, userConfigPath, projectConfigPath, projectRoot, problems };
  });

  const readToolsCache = fileSystem.readFileString(toolsCachePath).pipe(
    Effect.map((text) => {
      try {
        return Option.getOrElse(decodeToolsCache(JSON.parse(text)), () => ({}));
      } catch {
        return {};
      }
    }),
    Effect.orElseSucceed((): Record<string, McpServerTools> => ({})),
  );

  const list = Effect.fn("ClaudeMcpServers.list")(function* (input: McpServerListInput) {
    const collected = yield* collect(input);
    const cache: Readonly<Record<string, McpServerTools>> = yield* readToolsCache;
    const usedBy = (yield* providerInstances.listInstances).flatMap((instance) => {
      const driverName = MCP_SERVER_DRIVERS.get(instance.driverKind);
      if (!instance.enabled || driverName === undefined) return [];
      return [
        {
          instanceId: instance.instanceId,
          driverKind: instance.driverKind,
          displayName: instance.displayName ?? driverName,
          ...(instance.accentColor ? { accentColor: instance.accentColor } : {}),
        },
      ];
    });
    return {
      usedBy,
      servers: collected.servers.map(({ entry }) => {
        const tools = cache[toolsCacheKey(entry)];
        return tools ? { ...entry, tools } : entry;
      }),
      userConfigPath: collected.userConfigPath,
      projectConfigPath: collected.projectConfigPath,
      problems: collected.problems,
    } satisfies McpServerList;
  });

  /**
   * Connects to every enabled server once, lists its tools, and caches the result under T3 Code's
   * state dir. Runs only when asked (Check connections): stdio servers are started to do it.
   */
  const refreshTools = Effect.fn("ClaudeMcpServers.refreshTools")(function* (
    input: McpServerListInput,
  ) {
    const collected = yield* collect(input);
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const results = yield* Effect.forEach(
      collected.servers.filter(({ entry }) => entry.enabled),
      ({ raw, entry }) => {
        const launch = launchFor(entry, raw.config, collected.projectRoot, process.env);
        if (launch === undefined) return Effect.undefined;
        return mcpClient.listTools(launch, { timeout: TOOLS_TIMEOUT }).pipe(
          Effect.map((tools): McpServerTools => ({
            checkedAt,
            tools: tools.map((tool) => {
              const description = firstLine(tool.description);
              return description ? { name: tool.name, description } : { name: tool.name };
            }),
            approxTokens: approxToolTokens(tools),
          })),
          Effect.catchTags({
            McpClientError: (error) =>
              Effect.succeed<McpServerTools>({
                checkedAt,
                tools: [],
                approxTokens: 0,
                failure: error.stage,
              }),
          }),
          Effect.map((tools) => [toolsCacheKey(entry), tools] as const),
        );
      },
      { concurrency: 4 },
    );
    const fresh = results.filter((result) => result !== undefined);
    if (fresh.length === 0) return;
    yield* cacheLock
      .withPermits(1)(
        Effect.gen(function* () {
          const cache = { ...(yield* readToolsCache), ...Object.fromEntries(fresh) };
          const contents = yield* encodePrettyJson(cache);
          yield* writeFileStringAtomically({ filePath: toolsCachePath, contents }).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.provideService(Path.Path, path),
          );
        }),
      )
      .pipe(
        // A cache that can't be written costs only the next page load's tool counts.
        Effect.catch((error) =>
          Effect.logWarning("mcp-tools-cache.write-failed", { tag: error._tag }),
        ),
      );
  });

  /** Re-reads the file under the lock so a write never undoes another one. */
  const editDoc = Effect.fn("ClaudeMcpServers.editDoc")(function* (
    filePath: string,
    edit: (doc: JsonObject) => Effect.Effect<JsonObject, McpServerConfigError>,
  ) {
    const read = yield* readConfig(filePath);
    if (read.kind === "malformed") {
      return yield* new McpServerConfigError({ reason: "malformed", path: filePath });
    }
    if (read.kind === "unreadable") return yield* readFailed(filePath)(read.cause);
    const doc = read.kind === "ok" ? read.doc : {};
    const contents = yield* encodePrettyJson(yield* edit(doc)).pipe(
      Effect.mapError(
        (cause) => new McpServerConfigError({ reason: "write_failed", path: filePath, cause }),
      ),
    );
    yield* writeFileStringAtomically({ filePath, contents: `${contents}\n` }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (cause) => new McpServerConfigError({ reason: "write_failed", path: filePath, cause }),
      ),
    );
  }, writeLock.withPermits(1));

  /**
   * Edits one scope's server map: user in `.claude.json`, local in that file's entry for the
   * project, project in its `.mcp.json`.
   */
  const editScopeServers = Effect.fn("ClaudeMcpServers.editScopeServers")(function* (
    input: Pick<McpServerUpsertInput, "projectId" | "scope">,
    edit: (servers: JsonObject) => Effect.Effect<JsonObject, McpServerConfigError>,
  ) {
    const { userConfigPath, projectRoot } = yield* resolvePaths(input.projectId);
    const serversOf = (holder: JsonObject) =>
      isObject(holder.mcpServers) ? holder.mcpServers : {};
    if (input.scope === "user") {
      return yield* editDoc(userConfigPath, (doc) =>
        edit(serversOf(doc)).pipe(Effect.map((mcpServers) => ({ ...doc, mcpServers }))),
      );
    }
    if (projectRoot === undefined) {
      return yield* new McpServerConfigError({ reason: "project_not_found" });
    }
    if (input.scope === "project") {
      return yield* editDoc(path.join(projectRoot, ".mcp.json"), (doc) =>
        edit(serversOf(doc)).pipe(Effect.map((mcpServers) => ({ ...doc, mcpServers }))),
      );
    }
    const windows = (yield* HostProcess.Platform) === "win32";
    return yield* editDoc(userConfigPath, (doc) => {
      const entry = projectEntry(doc, projectRoot, windows);
      const key = projectEntryKey(doc, projectRoot, windows);
      const projects = isObject(doc.projects) ? doc.projects : {};
      return edit(serversOf(entry)).pipe(
        Effect.map((mcpServers) => ({
          ...doc,
          projects: { ...projects, [key]: { ...entry, mcpServers } },
        })),
      );
    });
  });

  const upsert = Effect.fn("ClaudeMcpServers.upsert")(function* (input: McpServerUpsertInput) {
    if (input.transport === "stdio" && !input.command?.trim()) {
      return yield* new McpServerConfigError({ reason: "missing_command" });
    }
    if (input.transport !== "stdio" && !input.url?.trim()) {
      return yield* new McpServerConfigError({ reason: "missing_url" });
    }
    yield* editScopeServers(input, (servers) => {
      const previousName = input.previousName;
      if (previousName !== undefined && !Object.hasOwn(servers, previousName)) {
        return Effect.fail(new McpServerConfigError({ reason: "not_found", server: previousName }));
      }
      if (input.name !== previousName && Object.hasOwn(servers, input.name)) {
        return Effect.fail(new McpServerConfigError({ reason: "duplicate", server: input.name }));
      }
      const config = buildServerConfig(
        input,
        previousName === undefined ? undefined : servers[previousName],
      );
      // Keep the entry where it was, so a rename doesn't reorder the file.
      const next: JsonObject = {};
      for (const [name, value] of Object.entries(servers)) {
        if (name === previousName) next[input.name] = config;
        else next[name] = value;
      }
      if (previousName === undefined) next[input.name] = config;
      return Effect.succeed(next);
    });
    return yield* list(input.projectId ? { projectId: input.projectId } : {});
  });

  const remove = Effect.fn("ClaudeMcpServers.remove")(function* (input: McpServerRemoveInput) {
    yield* editScopeServers(input, (servers) => {
      if (!Object.hasOwn(servers, input.name)) {
        return Effect.fail(new McpServerConfigError({ reason: "not_found", server: input.name }));
      }
      const { [input.name]: _removed, ...rest } = servers;
      return Effect.succeed(rest);
    });
    return yield* list(input.projectId ? { projectId: input.projectId } : {});
  });

  const status = Effect.fn("ClaudeMcpServers.status")(function* (input: McpServerListInput) {
    const { claude, projectRoot } = yield* resolvePaths(input.projectId);
    const listed = yield* list(input);
    const cwd = projectRoot ?? (yield* HostProcess.HomeDirectory);
    const [, result] = yield* Effect.all(
      [
        refreshTools(input),
        runClaudeCommand(claude, ["mcp", "list"], process.env, cwd).pipe(
          Effect.timeout(STATUS_TIMEOUT),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
          Effect.mapError((cause) => new McpServerConfigError({ reason: "status_failed", cause })),
          Effect.result,
        ),
      ],
      { concurrency: 2 },
    );
    if (result._tag === "Failure") return yield* result.failure;
    const commandResult = result.success;
    if (commandResult.code !== 0) {
      return yield* new McpServerConfigError({ reason: "status_failed" });
    }
    return {
      statuses: parseClaudeMcpListOutput(
        commandResult.stdout,
        listed.servers.map((server) => server.name),
      ),
    };
  });

  const setEnabled = Effect.fn("ClaudeMcpServers.setEnabled")(function* (
    input: McpServerSetEnabledInput,
  ) {
    const { userConfigPath, projectRoot } = yield* resolvePaths(input.projectId);
    if (projectRoot === undefined) {
      return yield* new McpServerConfigError({ reason: "project_not_found" });
    }
    const windows = (yield* HostProcess.Platform) === "win32";
    yield* editDoc(userConfigPath, (doc) => {
      const key = projectEntryKey(doc, projectRoot, windows);
      const entry = projectEntry(doc, projectRoot, windows);
      const others = disabledNames(entry).filter((name) => name !== input.name);
      const disabledMcpServers = input.enabled ? others : [...others, input.name];
      const projects = isObject(doc.projects) ? doc.projects : {};
      return Effect.succeed({
        ...doc,
        projects: { ...projects, [key]: { ...entry, disabledMcpServers } },
      });
    });
    return yield* list({ projectId: input.projectId });
  });

  const launch = Effect.fn("ClaudeMcpServers.launch")(function* (
    name: string,
    input: McpServerListInput,
  ) {
    const collected = yield* collect(input);
    // A project's own entry wins over a user entry of the same name, as in Claude Code.
    const found = collected.servers.findLast(({ entry }) => entry.name === name);
    if (!found || !found.entry.enabled) return undefined;
    return launchFor(found.entry, found.raw.config, collected.projectRoot, process.env);
  });

  return ClaudeMcpServers.of({ list, status, refreshTools, upsert, remove, setEnabled, launch });
});

export const layer = Layer.effect(ClaudeMcpServers, make);
