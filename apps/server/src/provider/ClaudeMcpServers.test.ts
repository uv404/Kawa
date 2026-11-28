import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as McpClient from "../mcpClient/McpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ClaudeMcpServers from "./ClaudeMcpServers.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";

const projectId = ProjectId.make("project-1");
const SECRET = "sk-live-do-not-leak";

/** A Claude home and a project folder in a temp dir, and the service pointed at both. */
const instance = (instanceId: string, driverKind: string, enabled: boolean) =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driverKind: ProviderDriverKind.make(driverKind),
    displayName: undefined,
    enabled,
  }) as unknown as ProviderInstance;

const setup = Effect.fn(function* (
  userConfig: string | undefined,
  instances: ReadonlyArray<ProviderInstance> = [instance("claudeAgent", "claudeAgent", true)],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-mcp-" });
  const home = path.join(root, "claude-home");
  const project = path.join(root, "project");
  yield* fs.makeDirectory(home, { recursive: true });
  yield* fs.makeDirectory(project, { recursive: true });
  const userConfigPath = path.join(home, ".claude.json");
  if (userConfig !== undefined) yield* fs.writeFileString(userConfigPath, userConfig);
  const stateBase = path.join(root, "t3");
  const layer = ClaudeMcpServers.layer.pipe(
    Layer.provide(McpClient.layer),
    Layer.provide(
      Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        listInstances: Effect.succeed(instances),
      } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]),
    ),
    Layer.provide(ServerConfig.layerTest(root, stateBase)),
    Layer.provide(
      Layer.succeed(ProjectService.ProjectService, {
        getShell: () => Effect.succeedSome({ id: projectId, workspaceRoot: project }),
      } as unknown as ProjectService.ProjectService["Service"]),
    ),
    Layer.provide(
      ServerSettings.layerTest({
        providerInstances: {
          [ProviderInstanceId.make("claudeAgent")]: {
            driver: "claudeAgent",
            config: { homePath: home },
          },
        },
      } as Parameters<typeof ServerSettings.layerTest>[0]),
    ),
  );
  const service = yield* ClaudeMcpServers.ClaudeMcpServers.pipe(Effect.provide(layer));
  const readJson = (filePath: string) =>
    fs.readFileString(filePath).pipe(Effect.map((text) => JSON.parse(text)));
  const { stateDir } = yield* ServerConfig.ServerConfig.pipe(
    Effect.provide(ServerConfig.layerTest(root, stateBase)),
  );
  return { service, userConfigPath, project, readJson, root, stateDir };
});

it.layer(NodeServices.layer)("ClaudeMcpServers", (it) => {
  it.effect("adds, edits and removes user servers, keeping other keys and hiding values", () =>
    Effect.gen(function* () {
      const { service, userConfigPath, readJson } = yield* setup(
        JSON.stringify({
          numStartups: 7,
          projects: { "/somewhere": { allowedTools: [] } },
          mcpServers: { first: { type: "http", url: "https://a.test/mcp", timeout: 5 } },
        }),
      );

      const added = yield* service.upsert({
        scope: "user",
        name: "docs",
        transport: "stdio",
        command: "npx",
        args: ["docs-mcp"],
        env: { API_TOKEN: SECRET, LOG: "info" },
      });
      assert.deepStrictEqual(
        added.servers.map((server) => [server.name, server.scope, server.envKeys]),
        [
          ["first", "user", []],
          ["docs", "user", ["API_TOKEN", "LOG"]],
        ],
      );
      assert.notInclude(JSON.stringify(added), SECRET);

      // Rename and change args; a null value keeps the stored token, a dropped key is removed.
      const edited = yield* service.upsert({
        scope: "user",
        name: "docs-2",
        previousName: "docs",
        transport: "stdio",
        command: "npx",
        args: ["docs-mcp", "--fast"],
        env: { API_TOKEN: null },
      });
      assert.notInclude(JSON.stringify(edited), SECRET);
      const afterEdit = yield* readJson(userConfigPath);
      assert.deepStrictEqual(Object.keys(afterEdit.mcpServers), ["first", "docs-2"]);
      assert.deepStrictEqual(afterEdit.mcpServers["docs-2"], {
        type: "stdio",
        command: "npx",
        args: ["docs-mcp", "--fast"],
        env: { API_TOKEN: SECRET },
      });

      // Editing an HTTP server keeps the keys T3 Code doesn't manage.
      yield* service.upsert({
        scope: "user",
        name: "first",
        previousName: "first",
        transport: "http",
        url: "https://b.test/mcp",
      });
      yield* service.remove({ scope: "user", name: "docs-2" });
      assert.deepStrictEqual(yield* readJson(userConfigPath), {
        numStartups: 7,
        projects: { "/somewhere": { allowedTools: [] } },
        mcpServers: { first: { type: "http", url: "https://b.test/mcp", timeout: 5 } },
      });

      const duplicate = yield* service
        .upsert({ scope: "user", name: "first", transport: "http", url: "https://c.test" })
        .pipe(Effect.flip);
      assert.strictEqual(duplicate.reason, "duplicate");
    }),
  );

  it.effect("writes project servers to .mcp.json and lists local ones beside them", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const { service, project, readJson } = yield* setup(undefined);
      // Claude keys local servers by the folder as opened, here with a trailing slash.
      const userConfig = (yield* service.list({})).userConfigPath;
      yield* fs.writeFileString(
        userConfig,
        JSON.stringify({
          projects: { [`${project}/`]: { mcpServers: { mine: { command: "local-mcp" } } } },
        }),
      );
      const listed = yield* service.upsert({
        projectId,
        scope: "project",
        name: "team",
        transport: "sse",
        url: "https://team.test/sse",
        headers: { Authorization: `Bearer ${SECRET}` },
      });
      assert.notInclude(JSON.stringify(listed), SECRET);
      assert.deepStrictEqual(
        listed.servers.map((server) => [server.name, server.scope, server.editable]),
        [
          ["team", "project", true],
          ["mine", "local", true],
        ],
      );
      assert.deepStrictEqual(yield* readJson(path.join(project, ".mcp.json")), {
        mcpServers: {
          team: {
            type: "sse",
            url: "https://team.test/sse",
            headers: { Authorization: `Bearer ${SECRET}` },
          },
        },
      });
    }),
  );

  it.effect("turns servers off and on per project, as Claude Code's /mcp toggle does", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { service, userConfigPath, project, readJson } = yield* setup(undefined);
      yield* fs.writeFileString(
        userConfigPath,
        JSON.stringify({
          userID: "keep-me",
          mcpServers: { docs: { command: "docs-mcp" }, other: { command: "other-mcp" } },
          projects: {
            [`${project}/`]: { allowedTools: ["Bash"], disabledMcpServers: ["other"] },
            "/elsewhere": { disabledMcpServers: ["docs"] },
          },
        }),
      );
      yield* fs.writeFileString(
        path.join(project, ".mcp.json"),
        JSON.stringify({ mcpServers: { team: { command: "team-mcp" } } }),
      );
      const enabled = (list: { servers: ReadonlyArray<{ name: string; enabled: boolean }> }) =>
        Object.fromEntries(list.servers.map((server) => [server.name, server.enabled]));

      // Without a project nothing is off: Claude has no global switch.
      assert.deepStrictEqual(enabled(yield* service.list({})), { docs: true, other: true });
      assert.deepStrictEqual(enabled(yield* service.list({ projectId })), {
        docs: true,
        other: false,
        team: true,
      });

      const off = yield* service.setEnabled({ projectId, name: "team", enabled: false });
      assert.deepStrictEqual(enabled(off), { docs: true, other: false, team: false });
      const on = yield* service.setEnabled({ projectId, name: "other", enabled: true });
      assert.deepStrictEqual(enabled(on), { docs: true, other: true, team: false });

      assert.deepStrictEqual(yield* readJson(userConfigPath), {
        userID: "keep-me",
        mcpServers: { docs: { command: "docs-mcp" }, other: { command: "other-mcp" } },
        projects: {
          [`${project}/`]: { allowedTools: ["Bash"], disabledMcpServers: ["team"] },
          "/elsewhere": { disabledMcpServers: ["docs"] },
        },
      });
    }),
  );

  it.effect("adds, edits and removes local servers in the project's entry only", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { service, userConfigPath, project, readJson } = yield* setup(undefined);
      const elsewhere = { mcpServers: { theirs: { command: "theirs-mcp" } } };
      yield* fs.writeFileString(
        userConfigPath,
        JSON.stringify({
          projects: {
            "/elsewhere": elsewhere,
            [`${project}/`]: { allowedTools: ["Bash"], mcpServers: { mine: { command: "old" } } },
          },
        }),
      );

      yield* service.upsert({
        projectId,
        scope: "local",
        name: "mine-2",
        previousName: "mine",
        transport: "stdio",
        command: "new",
        env: { TOKEN: SECRET },
      });
      const added = yield* service.upsert({
        projectId,
        scope: "local",
        name: "extra",
        transport: "http",
        url: "https://x.test/mcp",
      });
      assert.notInclude(JSON.stringify(added), SECRET);
      assert.deepStrictEqual(
        added.servers.map((server) => [server.name, server.scope, server.editable]),
        [
          ["mine-2", "local", true],
          ["extra", "local", true],
        ],
      );
      yield* service.remove({ projectId, scope: "local", name: "extra" });

      // The existing entry, keyed with a trailing slash, is the one edited; no second key appears.
      assert.deepStrictEqual(yield* readJson(userConfigPath), {
        projects: {
          "/elsewhere": elsewhere,
          [`${project}/`]: {
            allowedTools: ["Bash"],
            mcpServers: {
              "mine-2": { type: "stdio", command: "new", args: [], env: { TOKEN: SECRET } },
            },
          },
        },
      });
    }),
  );

  it.effect("names only enabled providers whose agent loads this list", () =>
    Effect.gen(function* () {
      const { service } = yield* setup(undefined, [
        instance("claudeAgent", "claudeAgent", true),
        instance("claude-work", "claudeAgent", false),
        instance("codex", "codex", true),
      ]);
      assert.deepStrictEqual(
        (yield* service.list({})).usedBy.map((user) => [
          String(user.instanceId),
          String(user.driverKind),
          user.displayName,
        ]),
        [["claudeAgent", "claudeAgent", "Claude"]],
      );
      const { service: none } = yield* setup(undefined, [instance("codex", "codex", true)]);
      assert.deepStrictEqual((yield* none.list({})).usedBy, []);
    }),
  );

  it.effect("reports a malformed config as text and never writes to it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const broken = `{"mcpServers": {"a": ${SECRET}`;
      const { service, userConfigPath } = yield* setup(broken);

      const listed = yield* service.list({});
      assert.deepStrictEqual(listed.problems, [
        { path: userConfigPath, message: "Claude Code can't parse this file." },
      ]);
      assert.notInclude(JSON.stringify(listed), SECRET);

      const failure = yield* service
        .upsert({ scope: "user", name: "x", transport: "stdio", command: "x" })
        .pipe(Effect.flip);
      assert.strictEqual(failure.reason, "malformed");
      assert.notInclude(failure.message, SECRET);
      assert.strictEqual(yield* fs.readFileString(userConfigPath), broken);
    }),
  );
});

it("parses Claude Code's health check output", () => {
  const output = [
    "Checking MCP server health…",
    "",
    "bad-stdio: false  - ✘ Failed to connect — CONNECTION_CLOSED: Connection closed",
    "docs: npx docs-mcp - ✓ Connected",
    "linear: https://mcp.linear.app/mcp (HTTP) - ! Needs authentication",
    "proj-one: false  - ⏸ Pending approval (run `claude` to approve)",
  ].join("\n");
  assert.deepStrictEqual(
    ClaudeMcpServers.parseClaudeMcpListOutput(output, [
      "bad-stdio",
      "docs",
      "linear",
      "proj-one",
      "missing",
    ]),
    {
      "bad-stdio": "failed",
      docs: "connected",
      linear: "needs-auth",
      "proj-one": "pending",
      missing: "unknown",
    },
  );
});

/** One stdio MCP server in plain Node, with one tool. */
const FIXTURE_MCP_SERVER = `
const readline = require("node:readline");
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "initialize") {
    send({ jsonrpc: "2.0", id: request.id, result: {
      protocolVersion: request.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "fixture", version: "1.0.0" },
    } });
  } else if (request.method === "tools/list") {
    send({ jsonrpc: "2.0", id: request.id, result: { tools: [
      { name: "search", description: "Search the docs.\\nMore detail.", inputSchema: { type: "object" } },
    ] } });
  }
});
`;

describe("ClaudeMcpServers tools", () => {
  it.live("caches each server's tools until its config changes, without secrets", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { service, userConfigPath, root, stateDir } = yield* setup(undefined);
      const script = path.join(root, "server.cjs");
      yield* fs.writeFileString(script, FIXTURE_MCP_SERVER);
      const server = { type: "stdio", command: process.execPath, args: [script] };
      yield* fs.writeFileString(
        userConfigPath,
        JSON.stringify({
          mcpServers: {
            docs: { ...server, env: { TOKEN: SECRET } },
            broken: { type: "stdio", command: path.join(root, "missing-binary") },
          },
        }),
      );

      yield* service.refreshTools({});
      const listed = yield* service.list({});
      const docs = listed.servers.find((entry) => entry.name === "docs");
      assert.deepStrictEqual(docs?.tools?.tools, [
        { name: "search", description: "Search the docs." },
      ]);
      assert.isAbove(docs?.tools?.approxTokens ?? 0, 0);
      assert.strictEqual(
        listed.servers.find((entry) => entry.name === "broken")?.tools?.failure,
        "connect",
      );
      const cacheText = yield* fs.readFileString(path.join(stateDir, "mcp-tools-cache.json"));
      assert.notInclude(cacheText, SECRET);
      assert.notInclude(JSON.stringify(listed), SECRET);

      // Editing the server makes its cached tools stale; a new token alone does not.
      yield* service.upsert({
        scope: "user",
        name: "docs",
        previousName: "docs",
        transport: "stdio",
        command: process.execPath,
        args: [script],
        env: { TOKEN: "rotated" },
      });
      assert.isDefined((yield* service.list({})).servers[0]?.tools);
      yield* service.upsert({
        scope: "user",
        name: "docs",
        previousName: "docs",
        transport: "stdio",
        command: process.execPath,
        args: [script, "--changed"],
        env: { TOKEN: null },
      });
      assert.isUndefined((yield* service.list({})).servers[0]?.tools);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
