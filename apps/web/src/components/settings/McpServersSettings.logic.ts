import type {
  McpServerEntry,
  McpServerTransport,
  McpServerUpsertInput,
  McpServerWritableScope,
  ProjectId,
} from "@t3tools/contracts";

/** An env var or header row. A stored value is never sent to the client: an empty draft keeps it. */
export interface McpServerValueDraft {
  readonly key: string;
  readonly value: string;
  readonly stored: boolean;
}

export interface McpServerDraft {
  readonly name: string;
  readonly scope: McpServerWritableScope;
  readonly transport: McpServerTransport;
  readonly command: string;
  /** One argument per line, so an argument may hold spaces. */
  readonly args: string;
  readonly url: string;
  readonly values: ReadonlyArray<McpServerValueDraft>;
}

export const emptyMcpServerDraft = (scope: McpServerWritableScope): McpServerDraft => ({
  name: "",
  scope,
  transport: "stdio",
  command: "",
  args: "",
  url: "",
  values: [],
});

export function mcpServerDraftFromEntry(entry: McpServerEntry): McpServerDraft {
  const transport = entry.transport === "other" ? "stdio" : entry.transport;
  return {
    name: entry.name,
    scope: entry.scope === "project" ? "project" : "user",
    transport,
    command: entry.command ?? "",
    args: (entry.args ?? []).join("\n"),
    url: entry.url ?? "",
    values: (transport === "stdio" ? entry.envKeys : entry.headerKeys).map((key) => ({
      key,
      value: "",
      stored: true,
    })),
  };
}

export function mcpServerUpsertInput(
  draft: McpServerDraft,
  previousName: string | undefined,
  projectId: ProjectId | undefined,
): McpServerUpsertInput {
  const values: Record<string, string | null> = {};
  for (const row of draft.values) {
    const key = row.key.trim();
    if (!key) continue;
    if (row.value !== "") values[key] = row.value;
    else if (row.stored) values[key] = null;
  }
  const common = {
    ...(projectId ? { projectId } : {}),
    scope: draft.scope,
    name: draft.name.trim(),
    ...(previousName !== undefined ? { previousName } : {}),
  };
  if (draft.transport === "stdio") {
    return {
      ...common,
      transport: "stdio",
      command: draft.command.trim(),
      args: draft.args
        .split(/\r?\n/)
        .map((arg) => arg.trim())
        .filter((arg) => arg !== ""),
      env: values,
    };
  }
  return { ...common, transport: draft.transport, url: draft.url.trim(), headers: values };
}
