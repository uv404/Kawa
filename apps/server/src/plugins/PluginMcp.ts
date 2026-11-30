import { PLUGIN_MANIFEST_FILE_NAME } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as McpClient from "../mcpClient/McpClient.ts";
import * as ClaudeMcpServers from "../provider/ClaudeMcpServers.ts";
import * as PluginHost from "./PluginHost.ts";

const McpArgs = Schema.Struct({
  server: Schema.String,
  tool: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Unknown),
});
const decodeMcpArgs = Schema.decodeUnknownEffect(McpArgs);
// Below a plugin call's 10 s limit, so a slow server fails the call instead of stopping the worker.
const MCP_TIMEOUT = Duration.seconds(8);

/**
 * `api.mcp.tools(server)` and `api.mcp.call(server, tool, args)` for plugin server code, against
 * servers in the shared MCP server list (Claude Code's config) that the plugin names in
 * `mcpServers`. Secrets in the server's env and headers stay on the main side.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* PluginHost.PluginHost;
    const servers = yield* ClaudeMcpServers.ClaudeMcpServers;
    const client = yield* McpClient.McpClient;

    yield* host.provideApi("mcp", (op, rawArgs, manifest) =>
      Effect.gen(function* () {
        const { server, tool, args } = yield* decodeMcpArgs(rawArgs).pipe(
          Effect.mapError((error) => `mcp.${op}: ${error.message}`),
        );
        if (!manifest.mcpServers?.includes(server)) {
          return yield* Effect.fail(
            `${server}: add it to "mcpServers" in ${PLUGIN_MANIFEST_FILE_NAME} first`,
          );
        }
        // shortcut: reads user-scope servers only; pass the view's project when plugins need project servers.
        const launch = yield* servers
          .launch(server, {})
          .pipe(Effect.mapError((error) => `${server}: ${error.message}`));
        if (launch === undefined) {
          return yield* Effect.fail(`needs ${server}: add it on the MCP servers page`);
        }
        const failed = (error: McpClient.McpClientError) => `${server}: ${error.message}`;
        if (op === "tools") {
          const tools = yield* client
            .listTools(launch, { timeout: MCP_TIMEOUT })
            .pipe(Effect.mapError(failed));
          return tools.map(({ name, description }) => ({ name, description: description ?? "" }));
        }
        if (op === "call" && tool !== undefined) {
          // shortcut: starts the server for each call; keep a connection per server when plugins call often.
          return yield* Effect.scoped(
            client
              .connect(launch)
              .pipe(Effect.flatMap((connection) => connection.callTool(tool, args))),
          ).pipe(
            Effect.timeout(MCP_TIMEOUT),
            Effect.mapError((error) =>
              error._tag === "McpClientError" ? failed(error) : `${server}: did not answer in time`,
            ),
          );
        }
        return yield* Effect.fail(`Unknown plugin API "mcp.${op}"`);
      }),
    );
  }),
).pipe(Layer.provide(McpClient.layer));
