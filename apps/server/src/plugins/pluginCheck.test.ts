import { describe, expect, it } from "vite-plus/test";

import {
  agentToolFindings,
  folderFindings,
  formatFindings,
  codeFenceRendererFindings,
  pendingInteractionFindings,
  settingsFindings,
  toolCallDisplayFindings,
  workflowFindings,
} from "./pluginCheck.ts";

const MB = 1024 * 1024;
const check = (overrides: Partial<Parameters<typeof folderFindings>[0]> = {}) =>
  folderFindings({
    pluginId: "kanban",
    folder: "C:\\Users\\a\\.t3\\plugins\\kanban",
    files: [],
    ...overrides,
  });

describe("folderFindings", () => {
  it("checks that each listed skill is shipped, or is a connector's the plugin names", () => {
    const findings = check({
      files: [
        { relative: "skills/kanban-cards/SKILL.md", size: 10 },
        { relative: "skills/kanban-extra/SKILL.md", size: 10 },
      ],
      skills: ["kanban-cards", "kanban-missing", "connector-jira", "connector-gitlab"],
      connectors: ["gitlab"],
    });
    expect(findings.map((finding) => [finding.level, finding.where])).toEqual([
      ["warning", "skills/kanban-extra"],
      ["error", "skills[1]"],
      ["error", "skills[2]"],
    ]);
  });

  it("reports nothing for a plain plugin", () => {
    expect(check({ files: [{ relative: "plugin.json", size: 100 }] })).toEqual([]);
    expect(formatFindings([])).toBe("No errors or warnings.");
  });

  it("flags native addons and dependencies without a lockfile", () => {
    const findings = check({
      packageJson: JSON.stringify({ dependencies: { leftpad: "1.0.0" } }),
      files: [{ relative: "node_modules/sharp/build/sharp.node", size: 10 }],
    });
    expect(findings.map((finding) => [finding.level, finding.where])).toEqual([
      ["error", "node_modules/sharp/build/sharp.node"],
      ["error", "package-lock.json"],
    ]);
    expect(
      check({
        packageJson: JSON.stringify({ dependencies: { leftpad: "1.0.0" } }),
        files: [{ relative: "package-lock.json", size: 1 }],
      }),
    ).toEqual([]);
  });

  it("warns above 5 MB of node_modules and fails above 50 MB", () => {
    const sized = (size: number) =>
      check({ files: [{ relative: "node_modules/a/index.js", size }] });
    expect(sized(4 * MB)).toEqual([]);
    expect(sized(6 * MB)).toMatchObject([{ level: "warning", where: "node_modules" }]);
    expect(sized(51 * MB)).toMatchObject([{ level: "error", where: "node_modules" }]);
  });

  it("warns on paths near the Windows limit and fails past it", () => {
    const deep = (length: number) =>
      check({ files: [{ relative: `node_modules/${"x".repeat(length)}`, size: 1 }] });
    expect(deep(100)).toEqual([]);
    expect(deep(180)).toMatchObject([{ level: "warning" }]);
    expect(deep(240)).toMatchObject([{ level: "error" }]);
  });

  it("requires skill names to start with the plugin id", () => {
    const findings = check({
      files: [
        { relative: "skills/kanban-cards/SKILL.md", size: 1 },
        { relative: "skills/cards/SKILL.md", size: 1 },
      ],
    });
    expect(findings).toMatchObject([{ level: "error", where: "skills/cards" }]);
    expect(formatFindings(findings)).toContain("error skills/cards: skill names must start");
  });
});

describe("agentToolFindings", () => {
  it("fails names past the 64-character MCP limit and warns on long text", () => {
    expect(agentToolFindings("kanban", [{ name: "add_card", description: "Add a card." }])).toEqual(
      [],
    );
    expect(
      agentToolFindings("kanban-board-pro", [
        {
          name: "x".repeat(40),
          description: "d".repeat(201),
          input: { type: "object", description: "s".repeat(1_000) },
        },
      ]).map((finding) => [finding.level, finding.where]),
    ).toEqual([
      ["error", "agentTools[0].name"],
      ["warning", "agentTools[0].description"],
      ["warning", "agentTools[0].input"],
    ]);
  });
});

describe("toolCallDisplayFindings", () => {
  it("accepts displays of the plugin's own tools and views only", () => {
    const manifest = {
      agentTools: [{ name: "add_card" }],
      views: [{ id: "card-row" }],
    };
    expect(
      toolCallDisplayFindings({
        ...manifest,
        toolCallDisplays: [{ tool: "add_card", view: "card-row" }],
      }),
    ).toEqual([]);
    expect(
      toolCallDisplayFindings({
        ...manifest,
        toolCallDisplays: [{ tool: "Bash", view: "missing" }],
      }).map((finding) => finding.where),
    ).toEqual(["toolCallDisplays[0].tool", "toolCallDisplays[0].view"]);
  });
});

describe("pendingInteractionFindings", () => {
  it("reports a missing view and a renderer listed twice", () => {
    expect(
      pendingInteractionFindings({
        views: [{ id: "ask-form" }],
        pendingInteractions: [
          { renderer: "ask", view: "ask-form" },
          { renderer: "ask", view: "missing" },
        ],
      }).map((finding) => finding.where),
    ).toEqual(["pendingInteractions[1].view", "pendingInteractions[1].renderer"]);
  });
});

describe("codeFenceRendererFindings", () => {
  it("reports a missing view and a language claimed twice, ignoring case", () => {
    expect(
      codeFenceRendererFindings({
        views: [{ id: "diagram" }],
        codeFenceRenderers: [
          { languages: ["mermaid", "dot"], view: "diagram" },
          { languages: ["Mermaid"], view: "missing" },
        ],
      }).map((finding) => finding.where),
    ).toEqual(["codeFenceRenderers[1].view", "codeFenceRenderers[1].languages[0]"]);
  });
});

describe("workflowFindings", () => {
  it("reports a missing file, one outside the folder, one the engine skips, and a name listed twice", () => {
    expect(
      workflowFindings(
        {
          workflows: [
            "workflows/ok.ts",
            "workflows/missing.ts",
            "../escape.ts",
            "workflows/my flow.ts",
            "other/ok.ts",
          ],
        },
        [{ relative: "workflows/ok.ts" }, { relative: "other/ok.ts" }],
      ).map((finding) => finding.where),
    ).toEqual(["workflows[1]", "workflows[2]", "workflows[3]", "workflows[4]"]);
  });
});

describe("settingsFindings", () => {
  it("reports a missing settings view, a select without options and a wrong default", () => {
    expect(
      settingsFindings({
        views: [],
        settingsView: "prefs",
        settings: [
          { key: "sort", title: "Sort", type: "select" },
          { key: "limit", title: "Limit", type: "number", default: "10" },
        ],
      }).map((finding) => finding.where),
    ).toEqual(["settingsView", "settings[0].options", "settings[1].default"]);
  });
});
