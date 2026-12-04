import * as Schema from "effect/Schema";

import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

/**
 * MCP servers in Claude Code's own config, which Claude Code and T3 Code share. `user` lives in
 * Claude's `.claude.json`, `project` in the project's `.mcp.json`, and `local` in that file's
 * entry for the project folder (`claude mcp add`'s default).
 */
export const McpServerScope = Schema.Literals(["user", "project", "local"]);
export type McpServerScope = typeof McpServerScope.Type;

export const ClaudeMcpServerTransport = Schema.Literals(["stdio", "http", "sse"]);
export type ClaudeMcpServerTransport = typeof ClaudeMcpServerTransport.Type;

/** Claude Code's own rule for server names. */
export const ClaudeMcpServerName = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[A-Za-z0-9_-]+$/, {
    message: "Use only letters, numbers, hyphens and underscores.",
  }),
);

/** What the last Check connections found, cached by T3 Code until the server's config changes. */
export const McpServerTools = Schema.Struct({
  checkedAt: Schema.String,
  /** Each tool's name and the first line of its description. */
  tools: Schema.Array(
    Schema.Struct({ name: Schema.String, description: Schema.optionalKey(Schema.String) }),
  ),
  /** Rough context cost: the JSON of names, descriptions and input schemas at ~4 chars a token. */
  approxTokens: Schema.Number,
  /** Set when the server could not be listed; `tools` is then empty. */
  failure: Schema.optionalKey(Schema.Literals(["timeout", "connect", "request"])),
});
export type McpServerTools = typeof McpServerTools.Type;

/** Env and header values can hold tokens, so a listing carries only their names. */
export const McpServerEntry = Schema.Struct({
  name: Schema.String,
  scope: McpServerScope,
  /** `other` is a type T3 Code does not edit, such as `ws` or `sdk`. */
  transport: Schema.Literals(["stdio", "http", "sse", "other"]),
  command: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  url: Schema.optionalKey(Schema.String),
  envKeys: Schema.Array(Schema.String),
  headerKeys: Schema.Array(Schema.String),
  editable: Schema.Boolean,
  /** False when the listed project turned it off (`disabledMcpServers`); true without a project. */
  enabled: Schema.Boolean,
  tools: Schema.optionalKey(McpServerTools),
});
export type McpServerEntry = typeof McpServerEntry.Type;

export const McpServerConfigProblem = Schema.Struct({
  path: Schema.String,
  message: Schema.String,
});

/** An enabled provider instance whose agent loads this list. */
export const McpServerListUser = Schema.Struct({
  instanceId: ProviderInstanceId,
  driverKind: ProviderDriverKind,
  displayName: Schema.String,
  accentColor: Schema.optionalKey(Schema.String),
});

export const McpServerList = Schema.Struct({
  servers: Schema.Array(McpServerEntry),
  /** Empty when no enabled provider uses it; the page then offers no edits. */
  usedBy: Schema.Array(McpServerListUser),
  userConfigPath: Schema.String,
  projectConfigPath: Schema.NullOr(Schema.String),
  /** Files Claude Code can't parse; T3 Code never writes to them. */
  problems: Schema.Array(McpServerConfigProblem),
});
export type McpServerList = typeof McpServerList.Type;

export const McpServerListInput = Schema.Struct({
  /** Adds that project's `.mcp.json` and local servers. */
  projectId: Schema.optionalKey(ProjectId),
});
export type McpServerListInput = typeof McpServerListInput.Type;

export const McpServerUpsertInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  scope: McpServerScope,
  name: ClaudeMcpServerName,
  /** The entry being edited; a different `name` renames it. */
  previousName: Schema.optionalKey(Schema.String),
  transport: ClaudeMcpServerTransport,
  command: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  url: Schema.optionalKey(Schema.String),
  /** A null value keeps the value already stored under that name; a missing name is removed. */
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
});
export type McpServerUpsertInput = typeof McpServerUpsertInput.Type;

export const McpServerRemoveInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  scope: McpServerScope,
  name: Schema.String,
});
export type McpServerRemoveInput = typeof McpServerRemoveInput.Type;

export const McpServerSetEnabledInput = Schema.Struct({
  projectId: ProjectId,
  name: Schema.String,
  enabled: Schema.Boolean,
});
export type McpServerSetEnabledInput = typeof McpServerSetEnabledInput.Type;

export const McpServerConnectionStatus = Schema.Literals([
  "connected",
  "failed",
  "needs-auth",
  "pending",
  "unknown",
]);
export type McpServerConnectionStatus = typeof McpServerConnectionStatus.Type;

/** Claude Code's own health check (`claude mcp list`), keyed by server name. */
export const McpServerStatusList = Schema.Struct({
  statuses: Schema.Record(Schema.String, McpServerConnectionStatus),
});
export type McpServerStatusList = typeof McpServerStatusList.Type;

export const McpServerConfigErrorReason = Schema.Literals([
  "malformed",
  "read_failed",
  "write_failed",
  "duplicate",
  "not_found",
  "missing_command",
  "missing_url",
  "project_not_found",
  "status_failed",
]);

export class McpServerConfigError extends Schema.TaggedError<McpServerConfigError>()(
  "McpServerConfigError",
  {
    reason: McpServerConfigErrorReason,
    path: Schema.optionalKey(Schema.String),
    server: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "malformed":
        return `Claude Code can't parse ${this.path ?? "its config"}. Fix the file, then try again.`;
      case "read_failed":
        return `Could not read ${this.path ?? "Claude Code's config"}.`;
      case "write_failed":
        return `Could not write ${this.path ?? "Claude Code's config"}.`;
      case "duplicate":
        return `A server named "${this.server ?? ""}" already exists here.`;
      case "not_found":
        return `No server named "${this.server ?? ""}" in this config.`;
      case "missing_command":
        return "A stdio server needs a command.";
      case "missing_url":
        return "An HTTP or SSE server needs a URL.";
      case "project_not_found":
        return "That project no longer exists.";
      case "status_failed":
        return "Claude Code could not check its MCP servers.";
    }
  }
}
