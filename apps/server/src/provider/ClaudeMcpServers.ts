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
  type McpServerUpsertInput,
  type ProjectId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ChildProcessSpawner } from "effect/process";

import * as ProjectService from "../project/ProjectService.ts";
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
    /** Turns a server off or on for one project, as Claude Code's own `/mcp` toggle does. */
    readonly setEnabled: (
      input: McpServerSetEnabledInput,
    ) => Effect.Effect<McpServerList, McpServerConfigError>;
    readonly remove: (
      input: McpServerRemoveInput,
    ) => Effect.Effect<McpServerList, McpServerConfigError>;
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

const entriesOf = (servers: unknown, scope: McpServerScope) =>
  isObject(servers)
    ? Object.entries(servers).flatMap(([name, config]) =>
        isObject(config) ? [toEntry(name, config, scope)] : [],
      )
    : [];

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

  const list = Effect.fn("ClaudeMcpServers.list")(function* (input: McpServerListInput) {
    const { userConfigPath, projectRoot } = yield* resolvePaths(input.projectId);
    const projectConfigPath = projectRoot ? path.join(projectRoot, ".mcp.json") : null;
    const windows = (yield* HostProcess.Platform) === "win32";
    const problems: Array<McpServerList["problems"][number]> = [];
    const servers: McpServerEntry[] = [];
    const note = (filePath: string, read: ConfigRead) => {
      if (read.kind === "malformed")
        problems.push({ path: filePath, message: "Claude Code can't parse this file." });
      if (read.kind === "unreadable")
        problems.push({ path: filePath, message: "Could not read this file." });
    };

    const user = yield* readConfig(userConfigPath);
    note(userConfigPath, user);
    if (user.kind === "ok") servers.push(...entriesOf(user.doc.mcpServers, "user"));
    if (projectConfigPath && projectRoot) {
      const project = yield* readConfig(projectConfigPath);
      note(projectConfigPath, project);
      if (project.kind === "ok") servers.push(...entriesOf(project.doc.mcpServers, "project"));
      if (user.kind === "ok") {
        const entry = projectEntry(user.doc, projectRoot, windows);
        servers.push(...entriesOf(entry.mcpServers, "local"));
        const disabled = new Set(disabledNames(entry));
        for (const [index, server] of servers.entries()) {
          if (disabled.has(server.name)) servers[index] = { ...server, enabled: false };
        }
      }
    }
    return { servers, userConfigPath, projectConfigPath, problems } satisfies McpServerList;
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
    const result = yield* runClaudeCommand(claude, ["mcp", "list"], process.env, cwd).pipe(
      Effect.timeout(STATUS_TIMEOUT),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError((cause) => new McpServerConfigError({ reason: "status_failed", cause })),
    );
    if (result.code !== 0) return yield* new McpServerConfigError({ reason: "status_failed" });
    return {
      statuses: parseClaudeMcpListOutput(
        result.stdout,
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

  return ClaudeMcpServers.of({ list, status, upsert, remove, setEnabled });
});

export const layer = Layer.effect(ClaudeMcpServers, make);
