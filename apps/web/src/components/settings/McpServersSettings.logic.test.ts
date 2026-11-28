import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { mcpServerDraftFromEntry, mcpServerUpsertInput } from "./McpServersSettings.logic";

describe("mcpServerUpsertInput", () => {
  it("keeps stored values it never saw, sends new ones, and drops blank rows", () => {
    const draft = mcpServerDraftFromEntry({
      name: "docs",
      scope: "project",
      transport: "stdio",
      command: "npx",
      args: ["docs-mcp", "--root", "My Docs"],
      envKeys: ["API_TOKEN", "OLD"],
      headerKeys: [],
      editable: true,
      enabled: true,
    });
    const input = mcpServerUpsertInput(
      {
        ...draft,
        values: [
          draft.values[0]!,
          { key: "NEW", value: "secret", stored: false },
          { key: "EMPTY", value: "", stored: false },
        ],
      },
      "docs",
      ProjectId.make("p"),
    );
    expect(input).toEqual({
      projectId: "p",
      scope: "project",
      name: "docs",
      previousName: "docs",
      transport: "stdio",
      command: "npx",
      args: ["docs-mcp", "--root", "My Docs"],
      env: { API_TOKEN: null, NEW: "secret" },
    });
  });
});
