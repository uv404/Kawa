import { PLUGIN_MANIFEST_FILE_NAME, ProjectId } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";

import * as McpClient from "../mcpClient/McpClient.ts";
import * as ClaudeMcpServers from "../provider/ClaudeMcpServers.ts";
import * as PluginHost from "./PluginHost.ts";

const McpArgs = Schema.Struct({
  server: Schema.String,
  tool: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Unknown),
  projectId: Schema.optionalKey(ProjectId),
});
const decodeMcpArgs = Schema.decodeUnknownEffect(McpArgs);
const launchKey = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
// Below a plugin call's 10 s limit, so a slow server fails the call instead of stopping the worker.
const MCP_TIMEOUT = Duration.seconds(8);
// A server stays running this long after its last call, so a plugin that polls reuses it.
const MCP_IDLE = Duration.minutes(5);

/**
 * `api.mcp.tools(server, { projectId })` and `api.mcp.call(server, tool, args, { projectId })` for
 * plugin server code, against servers in the shared MCP server list (Claude Code's config) that
 * the plugin names in `mcpServers`; a project adds its `.mcp.json` and local servers. Secrets in the
 * server's env and headers stay on the main side.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* PluginHost.PluginHost;
    const servers = yield* ClaudeMcpServers.ClaudeMcpServers;
    const client = yield* McpClient.McpClient;
    // One running server per launch, so a changed config starts a fresh one.
    const launches = new Map<string, McpClient.McpServerLaunch>();
    const connections = yield* RcMap.make({
      lookup: (key: string) => client.connect(launches.get(key)!),
      idleTimeToLive: MCP_IDLE,
    });
    const withConnection = <A>(
      launch: McpClient.McpServerLaunch,
      use: (connection: McpClient.McpConnection) => Effect.Effect<A, McpClient.McpClientError>,
    ) => {
      const key = launchKey(launch);
      launches.set(key, launch);
      return Effect.scoped(RcMap.get(connections, key).pipe(Effect.flatMap(use))).pipe(
        Effect.timeout(MCP_TIMEOUT),
        // A failed or hung server is dropped, so the next call starts it again.
        Effect.tapError(() => RcMap.invalidate(connections, key)),
      );
    };

    yield* host.provideApi("mcp", (op, rawArgs, manifest) =>
      Effect.gen(function* () {
        const { server, tool, args, projectId } = yield* decodeMcpArgs(rawArgs).pipe(
          Effect.mapError((error) => `mcp.${op}: ${error.message}`),
        );
        if (!manifest.mcpServers?.includes(server)) {
          return yield* Effect.fail(
            `${server}: add it to "mcpServers" in ${PLUGIN_MANIFEST_FILE_NAME} first`,
          );
        }
        const launch = yield* servers
          .launch(server, projectId === undefined ? {} : { projectId })
          .pipe(Effect.mapError((error) => `${server}: ${error.message}`));
        if (launch === undefined) {
          return yield* Effect.fail(`needs ${server}: add it on the MCP servers page`);
        }
        const failed = (error: McpClient.McpClientError | { readonly _tag: "TimeoutError" }) =>
          error._tag === "McpClientError"
            ? `${server}: ${error.message}`
            : `${server}: did not answer in time`;
        if (op === "tools") {
          const tools = yield* withConnection(launch, (connection) => connection.listTools).pipe(
            Effect.mapError(failed),
          );
          return tools.map(({ name, description }) => ({ name, description: description ?? "" }));
        }
        if (op === "call" && tool !== undefined) {
          return yield* withConnection(launch, (connection) =>
            connection.callTool(tool, args),
          ).pipe(Effect.mapError(failed));
        }
        return yield* Effect.fail(`Unknown plugin API "mcp.${op}"`);
      }),
    );
  }),
).pipe(Layer.provide(McpClient.layer));
