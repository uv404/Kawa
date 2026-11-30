import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** How to reach one MCP server. Values may hold secrets; they never leave this module. */
export type McpServerLaunch =
  | {
      readonly transport: "stdio";
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      readonly env: Readonly<Record<string, string>>;
      readonly cwd?: string | undefined;
    }
  | {
      readonly transport: "http" | "sse";
      readonly url: string;
      readonly headers: Readonly<Record<string, string>>;
    };

export interface McpToolInfo {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema: unknown;
}

export interface McpConnection {
  readonly listTools: Effect.Effect<ReadonlyArray<McpToolInfo>, McpClientError>;
  /** The tool's result as the server sent it (`content`, `structuredContent`, `isError`). */
  readonly callTool: (name: string, args: unknown) => Effect.Effect<unknown, McpClientError>;
}

export class McpClientError extends Schema.TaggedError<McpClientError>()("McpClientError", {
  stage: Schema.Literals(["connect", "request", "timeout"]),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.stage) {
      case "connect":
        return "Could not connect to the MCP server.";
      case "request":
        return "The MCP server failed the request.";
      case "timeout":
        return "The MCP server did not answer in time.";
    }
  }
}

/**
 * A minimal MCP client over stdio, streamable HTTP or SSE, built on the official SDK. A connection
 * lives as long as its scope: closing the scope closes the session and, for stdio, kills the
 * server's whole process tree.
 */
export class McpClient extends Context.Service<
  McpClient,
  {
    readonly connect: (
      launch: McpServerLaunch,
    ) => Effect.Effect<McpConnection, McpClientError, Scope.Scope>;
    /** Connects, lists every tool, and closes, all within `timeout`. */
    readonly listTools: (
      launch: McpServerLaunch,
      options: { readonly timeout: Duration.Input },
    ) => Effect.Effect<ReadonlyArray<McpToolInfo>, McpClientError>;
  }
>()("t3/mcpClient/McpClient") {}

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const encoder = new TextEncoder();

  /** The SDK's message framing over a child the Effect spawner owns, so it kills the tree. */
  const stdioTransport = Effect.fnUntraced(function* (
    launch: Extract<McpServerLaunch, { transport: "stdio" }>,
  ) {
    const resolved = yield* resolveSpawnCommand(launch.command, launch.args);
    const handle = yield* spawner.spawn(
      ChildProcess.make(resolved.command, resolved.args, {
        env: launch.env,
        extendEnv: true,
        shell: resolved.shell,
        ...(launch.cwd ? { cwd: launch.cwd } : {}),
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      }),
    );
    const outgoing = yield* Queue.unbounded<Uint8Array>();
    const transport: Transport = {
      start: async () => {},
      send: async (message) => {
        Queue.offerUnsafe(outgoing, encoder.encode(serializeMessage(message)));
      },
      close: async () => {
        transport.onclose?.();
      },
    };
    yield* Stream.fromQueue(outgoing).pipe(
      Stream.run(handle.stdin),
      Effect.ignore,
      Effect.forkScoped,
    );
    const buffer = new ReadBuffer();
    yield* handle.stdout.pipe(
      Stream.runForEach((chunk) =>
        Effect.sync(() => {
          buffer.append(Buffer.from(chunk));
          while (true) {
            try {
              const message = buffer.readMessage();
              if (message === null) return;
              transport.onmessage?.(message);
            } catch (error) {
              transport.onerror?.(error instanceof Error ? error : new Error("Invalid message"));
            }
          }
        }),
      ),
      Effect.ignore,
      Effect.ensuring(Effect.sync(() => transport.onclose?.())),
      Effect.forkScoped,
    );
    return transport;
  });

  const connect = Effect.fn("McpClient.connect")(function* (launch: McpServerLaunch) {
    const transport: Transport =
      launch.transport === "stdio"
        ? yield* stdioTransport(launch).pipe(
            Effect.mapError((cause) => new McpClientError({ stage: "connect", cause })),
          )
        : yield* Effect.try({
            try: () => {
              const url = new URL(launch.url);
              const requestInit = { headers: { ...launch.headers } };
              return launch.transport === "http"
                ? new StreamableHTTPClientTransport(url, { requestInit })
                : new SSEClientTransport(url, { requestInit });
            },
            catch: (cause) => new McpClientError({ stage: "connect", cause }),
          });
    const client = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: async () => {
          const created = new Client({ name: "t3code", version: "1.0.0" });
          await created.connect(transport);
          return created;
        },
        catch: (cause) => new McpClientError({ stage: "connect", cause }),
      }),
      (created) =>
        Effect.tryPromise({
          try: () => created.close(),
          catch: (cause) => new McpClientError({ stage: "request", cause }),
        }).pipe(Effect.timeout("2 seconds"), Effect.ignore),
    );
    const listTools = Effect.tryPromise({
      try: async () => {
        const tools: McpToolInfo[] = [];
        let cursor: string | undefined;
        do {
          const page = await client.listTools(cursor === undefined ? undefined : { cursor });
          for (const tool of page.tools) {
            tools.push({
              name: tool.name,
              description: tool.description,
              inputSchema: tool.inputSchema,
            });
          }
          cursor = page.nextCursor;
        } while (cursor !== undefined);
        return tools;
      },
      catch: (cause) => new McpClientError({ stage: "request", cause }),
    });
    const callTool = (name: string, args: unknown) =>
      Effect.tryPromise({
        try: () =>
          client.callTool({
            name,
            arguments:
              typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {},
          }),
        catch: (cause) => new McpClientError({ stage: "request", cause }),
      });
    return { listTools, callTool } satisfies McpConnection;
  });

  const listTools = Effect.fn("McpClient.listTools")(function* (
    launch: McpServerLaunch,
    options: { readonly timeout: Duration.Input },
  ) {
    return yield* Effect.scoped(
      connect(launch).pipe(Effect.flatMap((connection) => connection.listTools)),
    ).pipe(
      Effect.timeout(options.timeout),
      Effect.catchTags({
        TimeoutError: (cause) => Effect.fail(new McpClientError({ stage: "timeout", cause })),
      }),
    );
  });

  return McpClient.of({ connect, listTools });
});

export const layer = Layer.effect(McpClient, make);
