import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as McpClient from "./McpClient.ts";

/** A stdio MCP server in plain Node: answers initialize and tools/list, ignores notifications. */
const FIXTURE_MCP_SERVER = `
const readline = require("node:readline");
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.id === undefined) return;
  if (request.method === "initialize") {
    send({ jsonrpc: "2.0", id: request.id, result: {
      protocolVersion: request.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "fixture", version: "1.0.0" },
    } });
  } else if (request.method === "tools/list") {
    send({ jsonrpc: "2.0", id: request.id, result: { tools: [
      { name: "search", description: "Search the docs.\\nSecond line.", inputSchema: { type: "object", properties: { q: { type: "string" } } } },
      { name: "token", description: "Echo " + (process.env.FIXTURE_TOKEN ? "configured" : "missing"), inputSchema: { type: "object" } },
    ] } });
  }
});
`;

const HANGING_MCP_SERVER = `process.stdin.resume(); setInterval(() => {}, 1000);`;

const writeScript = Effect.fn(function* (contents: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-mcp-client-" });
  const file = path.join(directory, "server.cjs");
  yield* fs.writeFileString(file, contents);
  return file;
});

const layer = Layer.provideMerge(McpClient.layer, NodeServices.layer);

describe("McpClient", () => {
  it.live("lists a stdio server's tools and passes its env", () =>
    Effect.gen(function* () {
      const client = yield* McpClient.McpClient;
      const script = yield* writeScript(FIXTURE_MCP_SERVER);
      const tools = yield* client.listTools(
        {
          transport: "stdio",
          command: process.execPath,
          args: [script],
          env: { FIXTURE_TOKEN: "x" },
        },
        { timeout: "20 seconds" },
      );
      assert.deepStrictEqual(
        tools.map((tool) => [tool.name, tool.description]),
        [
          ["search", "Search the docs.\nSecond line."],
          ["token", "Echo configured"],
        ],
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.live("gives up on a server that never answers", () =>
    Effect.gen(function* () {
      const client = yield* McpClient.McpClient;
      const script = yield* writeScript(HANGING_MCP_SERVER);
      const failure = yield* client
        .listTools(
          { transport: "stdio", command: process.execPath, args: [script], env: {} },
          { timeout: "1 second" },
        )
        .pipe(Effect.flip);
      assert.strictEqual(failure.stage, "timeout");
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
});
