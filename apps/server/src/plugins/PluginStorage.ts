// oxlint-disable effecttsgo/node-builtin-import -- hashes scope ids into folder names.
import * as NodeCrypto from "node:crypto";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import type { ApplicationStoredEvent } from "@t3tools/contracts";

import * as ServerConfig from "../config.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";

export class PluginStorageInputError extends Schema.TaggedError<PluginStorageInputError>()(
  "PluginStorageInputError",
  {
    field: Schema.Literals(["pluginId", "scope", "key", "value", "name", "data", "operation"]),
    problem: Schema.String,
  },
) {
  override get message(): string {
    return `storage ${this.field}: ${this.problem}`;
  }
}

export class PluginStorageIoError extends Schema.TaggedError<PluginStorageIoError>()(
  "PluginStorageIoError",
  { pluginId: Schema.String, operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `${this.pluginId}: storage ${this.operation} failed`;
  }
}

export type PluginStorageError = PluginStorageInputError | PluginStorageIoError;

/** `"plugin"`, `"project:<projectId>"` or `"thread:<threadId>"`, as plugin code and file URLs name it. */
export type PluginStorageScope = string;

export class PluginStorage extends Context.Service<
  PluginStorage,
  {
    /**
     * Runs one storage call from a plugin's server code. `pluginId` is the worker's own id, never
     * one the plugin sends, so a plugin only reaches its own data. Every argument is validated here.
     */
    readonly handle: (
      pluginId: string,
      operation: unknown,
      args: ReadonlyArray<unknown>,
    ) => Effect.Effect<unknown, PluginStorageError>;
    /** Where a stored file is on disk, for serving it to views; `undefined` when there is none. */
    readonly filePath: (
      pluginId: string,
      scope: string,
      name: string,
    ) => Effect.Effect<string | undefined, PluginStorageError>;
    /** Deletes everything a plugin stored, in every scope. For deleting the plugin itself. */
    readonly removePlugin: (pluginId: string) => Effect.Effect<void, PluginStorageError>;
    /** Deletes every plugin's data for a project or thread scope, e.g. `"thread:<threadId>"`. */
    readonly removeScope: (scope: string) => Effect.Effect<void, PluginStorageError>;
  }
>()("t3/plugins/PluginStorage") {}

const VALUE_MAX_BYTES = 1024 * 1024;
const FILE_MAX_BYTES = 50 * 1024 * 1024;
const KEY_MAX_LENGTH = 512;
const SCOPE_ID_MAX_LENGTH = 256;

// A kept plugin's id, or a draft's `<id>@<threadId>` key with its own scratch storage.
const PLUGIN_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:@[A-Za-z0-9_~-]+)?$/;
const SCOPE = /^(project|thread):([\s\S]+)$/;
// One flat name per file: no folders, no dot files (temp files), nothing Windows would rewrite.
const FILE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9_-])?$/;
const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

const Json = Schema.fromJsonString(Schema.Unknown);
const decodeJson = Schema.decodeEffect(Json);
const encodeJson = Schema.encodeEffect(Json);

const invalid = (field: PluginStorageInputError["field"], problem: string) =>
  Effect.fail(new PluginStorageInputError({ field, problem }));

const checkPluginId = (pluginId: string) =>
  PLUGIN_ID.test(pluginId) ? Effect.succeed(pluginId) : invalid("pluginId", "not a plugin id");

/**
 * The scope's row key and folder. Thread ids can hold `:` and differ only by case, so folders use a
 * hash of the id, which is also short enough for Windows paths.
 */
const parseScope = (scope: unknown) => {
  if (scope === "plugin") return Effect.succeed({ key: scope, folder: "plugin" });
  const match = typeof scope === "string" ? SCOPE.exec(scope) : null;
  if (!match || match[2]!.length > SCOPE_ID_MAX_LENGTH) {
    return invalid("scope", 'expected "plugin", "project:<projectId>" or "thread:<threadId>"');
  }
  const hash = NodeCrypto.createHash("sha256").update(match[2]!).digest("hex").slice(0, 32);
  return Effect.succeed({ key: scope as string, folder: `${match[1]}s/${hash}` });
};

const checkKey = (key: unknown) =>
  typeof key === "string" && key.length > 0 && key.length <= KEY_MAX_LENGTH
    ? Effect.succeed(key)
    : invalid("key", `expected a string of 1 to ${KEY_MAX_LENGTH} characters`);

const checkName = (name: unknown) =>
  typeof name === "string" && FILE_NAME.test(name) && !WINDOWS_DEVICE_NAME.test(name)
    ? Effect.succeed(name)
    : invalid("name", "expected a file name of letters, digits, '.', '_' or '-', with no folders");

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const root = path.join(config.stateDir, "plugin-storage");

  yield* sql`PRAGMA journal_mode = WAL`;
  yield* sql`PRAGMA busy_timeout = 5000`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS plugin_kv (
      plugin_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (plugin_id, scope, key)
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX IF NOT EXISTS plugin_kv_scope ON plugin_kv (scope)`;

  const io =
    (pluginId: string, operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.mapError((cause) => new PluginStorageIoError({ pluginId, operation, cause })),
      );

  const folderOf = (pluginId: string, scope: { readonly folder: string }) =>
    path.join(root, pluginId, scope.folder);

  const keyValue = Effect.fn("PluginStorage.keyValue")(function* (
    pluginId: string,
    operation: "get" | "set" | "delete" | "keys",
    args: ReadonlyArray<unknown>,
  ) {
    const scope = yield* parseScope(args[0]);
    if (operation === "keys") {
      const rows = yield* sql<{ readonly key: string }>`
        SELECT key FROM plugin_kv WHERE plugin_id = ${pluginId} AND scope = ${scope.key} ORDER BY key
      `.pipe(io(pluginId, operation));
      return rows.map((row) => row.key);
    }
    const key = yield* checkKey(args[1]);
    if (operation === "get") {
      const rows = yield* sql<{ readonly value: string }>`
        SELECT value FROM plugin_kv
        WHERE plugin_id = ${pluginId} AND scope = ${scope.key} AND key = ${key}
      `.pipe(io(pluginId, operation));
      return rows[0] === undefined
        ? undefined
        : yield* decodeJson(rows[0].value).pipe(io(pluginId, operation));
    }
    if (operation === "delete" || args[2] === undefined) {
      yield* sql`
        DELETE FROM plugin_kv WHERE plugin_id = ${pluginId} AND scope = ${scope.key} AND key = ${key}
      `.pipe(io(pluginId, operation));
      return undefined;
    }
    const value = yield* encodeJson(args[2]).pipe(
      Effect.catchTags({ SchemaError: () => invalid("value", "not JSON") }),
    );
    if (typeof value !== "string") return yield* invalid("value", "not JSON");
    if (Buffer.byteLength(value) > VALUE_MAX_BYTES) {
      return yield* invalid("value", "larger than 1 MB as JSON; store it as a file");
    }
    yield* sql`
      INSERT INTO plugin_kv (plugin_id, scope, key, value)
      VALUES (${pluginId}, ${scope.key}, ${key}, ${value})
      ON CONFLICT (plugin_id, scope, key) DO UPDATE SET value = excluded.value
    `.pipe(io(pluginId, operation));
    return undefined;
  });

  const files = Effect.fn("PluginStorage.files")(function* (
    pluginId: string,
    operation: "readFile" | "writeFile" | "deleteFile" | "listFiles",
    args: ReadonlyArray<unknown>,
  ) {
    const folder = folderOf(pluginId, yield* parseScope(args[0]));
    if (operation === "listFiles") {
      const names = yield* fs
        .readDirectory(folder)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      return names.filter((name) => FILE_NAME.test(name)).toSorted();
    }
    const file = path.join(folder, yield* checkName(args[1]));
    if (operation === "readFile") {
      const exists = yield* fs.exists(file).pipe(io(pluginId, operation));
      return exists ? yield* fs.readFile(file).pipe(io(pluginId, operation)) : undefined;
    }
    if (operation === "deleteFile") {
      yield* fs.remove(file, { force: true }).pipe(io(pluginId, operation));
      return undefined;
    }
    const data = args[2];
    const bytes =
      typeof data === "string"
        ? new TextEncoder().encode(data)
        : data instanceof Uint8Array
          ? data
          : yield* invalid("data", "expected a string or a Uint8Array");
    if (bytes.byteLength > FILE_MAX_BYTES) return yield* invalid("data", "larger than 50 MB");
    // Write then rename, so a crash never leaves a half-written file under the real name.
    const temp = path.join(folder, `.${NodeCrypto.randomUUID()}.tmp`);
    yield* fs.makeDirectory(folder, { recursive: true }).pipe(
      Effect.andThen(fs.writeFile(temp, bytes)),
      Effect.andThen(fs.rename(temp, file)),
      Effect.tapError(() => fs.remove(temp, { force: true }).pipe(Effect.ignore)),
      io(pluginId, operation),
    );
    return undefined;
  });

  const handle = Effect.fn("PluginStorage.handle")(function* (
    pluginId: string,
    operation: unknown,
    args: ReadonlyArray<unknown>,
  ) {
    yield* checkPluginId(pluginId);
    switch (operation) {
      case "get":
      case "set":
      case "delete":
      case "keys":
        return yield* keyValue(pluginId, operation, args);
      case "readFile":
      case "writeFile":
      case "deleteFile":
      case "listFiles":
        return yield* files(pluginId, operation, args);
      default:
        return yield* invalid("operation", "unknown storage operation");
    }
  });

  const filePath = Effect.fn("PluginStorage.filePath")(function* (
    pluginId: string,
    scope: string,
    name: string,
  ) {
    yield* checkPluginId(pluginId);
    const file = path.join(folderOf(pluginId, yield* parseScope(scope)), yield* checkName(name));
    const info = yield* fs.stat(file).pipe(Effect.option);
    return info._tag === "Some" && info.value.type === "File" ? file : undefined;
  });

  const removePlugin = Effect.fn("PluginStorage.removePlugin")(function* (pluginId: string) {
    yield* checkPluginId(pluginId);
    yield* sql`DELETE FROM plugin_kv WHERE plugin_id = ${pluginId}`.pipe(io(pluginId, "remove"));
    yield* fs
      .remove(path.join(root, pluginId), { recursive: true, force: true })
      .pipe(io(pluginId, "remove"));
  });

  const removeScope = Effect.fn("PluginStorage.removeScope")(function* (scope: string) {
    const parsed = yield* parseScope(scope);
    if (parsed.key === "plugin") return yield* invalid("scope", "expected a project or thread");
    yield* sql`DELETE FROM plugin_kv WHERE scope = ${parsed.key}`.pipe(io("*", "remove"));
    const plugins = yield* fs
      .readDirectory(root)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    yield* Effect.forEach(
      plugins.filter((name) => PLUGIN_ID.test(name)),
      (pluginId) =>
        fs
          .remove(folderOf(pluginId, parsed), { recursive: true, force: true })
          .pipe(io(pluginId, "remove")),
      { discard: true },
    );
  });

  return PluginStorage.of({ handle, filePath, removePlugin, removeScope });
});

/** Key-value rows in `plugin-storage.sqlite` and files in `plugin-storage/`, both in the state folder. */
export const layer = Layer.effect(PluginStorage, make).pipe(
  Layer.provide(
    Layer.unwrap(
      Effect.gen(function* () {
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fs.makeDirectory(stateDir, { recursive: true }).pipe(Effect.orDie);
        // Its own small connection: plugin traffic never waits on or locks the app database.
        return NodeSqliteClient.layer({ filename: path.join(stateDir, "plugin-storage.sqlite") });
      }),
    ),
  ),
);

/** The project or thread scope whose data an event deletes, if any. */
export const deletedScopeOf = (stored: ApplicationStoredEvent): string | undefined => {
  if ("event" in stored) {
    return stored.event.type === "thread.deleted" ? `thread:${stored.event.threadId}` : undefined;
  }
  return stored.type === "project.deleted" ? `project:${stored.aggregateId}` : undefined;
};

/**
 * Deletes plugin data with the thread or project it belongs to. A project's threads are deleted
 * with it, each with its own event.
 */
export const layerDeletionCleanup = Layer.effectDiscard(
  Effect.gen(function* () {
    const storage = yield* PluginStorage;
    const events = yield* OrchestrationEventStore.OrchestrationEventStore;
    // shortcut: follows live events only, so a deletion while this fiber is down leaves the data;
    // sweep scopes against the projection on start if orphans show up.
    const latest = yield* events.latestApplicationSequence;
    yield* events.streamApplicationEvents({ afterSequence: latest }).pipe(
      Stream.runForEach((stored) => {
        const scope = deletedScopeOf(stored);
        if (scope === undefined) return Effect.void;
        return storage
          .removeScope(scope)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("plugin storage cleanup failed", { scope, error }),
            ),
          );
      }),
      Effect.catch((error) => Effect.logWarning("plugin storage cleanup stopped", error)),
      Effect.forkScoped,
    );
  }),
);
