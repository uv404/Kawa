import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { ApplicationStoredEvent } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as PluginStorage from "./PluginStorage.ts";

/** A storage instance over `baseDir`; building it again is a host restart. */
const storageAt = (baseDir: string) =>
  PluginStorage.layer.pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
    Layer.provideMerge(NodeServices.layer),
  );

const withStorage = <A, E>(
  baseDir: string,
  body: (storage: PluginStorage.PluginStorage["Service"]) => Effect.Effect<A, E>,
) => PluginStorage.PluginStorage.pipe(Effect.flatMap(body), Effect.provide(storageAt(baseDir)));

const tempBaseDir = FileSystem.FileSystem.pipe(
  Effect.flatMap((fs) => fs.makeTempDirectoryScoped({ prefix: "t3-plugin-storage-test-" })),
);

describe("PluginStorage", () => {
  it.live("keeps plugins and scopes apart", () =>
    Effect.gen(function* () {
      const baseDir = yield* tempBaseDir;
      yield* withStorage(baseDir, (storage) =>
        Effect.gen(function* () {
          const scopes = ["plugin", "project:p1", "project:p2", "thread:t1", "thread:mcp:T1"];
          for (const pluginId of ["alpha", "beta"]) {
            for (const scope of scopes) {
              yield* storage.handle(pluginId, "set", [scope, "k", `${pluginId} ${scope}`]);
              yield* storage.handle(pluginId, "writeFile", [
                scope,
                "f.txt",
                `${pluginId} ${scope}`,
              ]);
            }
          }
          for (const pluginId of ["alpha", "beta"]) {
            for (const scope of scopes) {
              expect(yield* storage.handle(pluginId, "get", [scope, "k"])).toBe(
                `${pluginId} ${scope}`,
              );
              const bytes = yield* storage.handle(pluginId, "readFile", [scope, "f.txt"]);
              expect(new TextDecoder().decode(bytes as Uint8Array)).toBe(`${pluginId} ${scope}`);
              expect(yield* storage.handle(pluginId, "keys", [scope])).toEqual(["k"]);
              expect(yield* storage.handle(pluginId, "listFiles", [scope])).toEqual(["f.txt"]);
            }
          }
          // Ids that differ only by case are different scopes, even on case-insensitive disks.
          expect(yield* storage.handle("alpha", "get", ["thread:T1", "k"])).toBeUndefined();
          expect(
            yield* storage.handle("alpha", "readFile", ["thread:T1", "f.txt"]),
          ).toBeUndefined();

          yield* storage.handle("alpha", "set", ["plugin", "k", undefined]);
          expect(yield* storage.handle("alpha", "get", ["plugin", "k"])).toBeUndefined();
          yield* storage.handle("alpha", "deleteFile", ["plugin", "f.txt"]);
          expect(yield* storage.handle("alpha", "listFiles", ["plugin"])).toEqual([]);
          expect(yield* storage.handle("beta", "get", ["plugin", "k"])).toBe("beta plugin");
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("rejects bad ids, scopes, keys, names and values with text naming the field", () =>
    Effect.gen(function* () {
      const baseDir = yield* tempBaseDir;
      yield* withStorage(baseDir, (storage) =>
        Effect.gen(function* () {
          const failure = (pluginId: string, operation: unknown, args: Array<unknown>) =>
            storage.handle(pluginId, operation, args).pipe(
              Effect.as("unexpected success"),
              Effect.flip,
              Effect.map((error) => error.message),
            );
          expect(yield* failure("../beta", "get", ["plugin", "k"])).toContain("pluginId");
          expect(yield* failure("Alpha", "get", ["plugin", "k"])).toContain("pluginId");
          for (const scope of [
            "",
            "global",
            "project:",
            "thread",
            7,
            `thread:${"x".repeat(257)}`,
          ]) {
            expect(yield* failure("alpha", "get", [scope, "k"])).toContain("storage scope");
          }
          for (const key of ["", 7, undefined, "k".repeat(513)]) {
            expect(yield* failure("alpha", "get", ["plugin", key])).toContain("storage key");
          }
          for (const name of ["../x", "a/b", "a\\b", ".hidden", "x.", "con", "NUL.txt", "", 7]) {
            expect(yield* failure("alpha", "writeFile", ["plugin", name, "x"])).toContain(
              "storage name",
            );
          }
          expect(yield* failure("alpha", "set", ["plugin", "k", 10n])).toContain("storage value");
          expect(
            yield* failure("alpha", "set", ["plugin", "k", "x".repeat(1024 * 1024)]),
          ).toContain("larger than 1 MB");
          expect(yield* failure("alpha", "writeFile", ["plugin", "a", { bytes: 1 }])).toContain(
            "storage data",
          );
          expect(yield* failure("alpha", "drop", ["plugin"])).toContain("storage operation");
          const escape = yield* storage
            .filePath("alpha", "plugin", "../../statev2.sqlite")
            .pipe(Effect.flip);
          expect(escape.message).toContain("storage name");
          expect(yield* storage.filePath("alpha", "plugin", "missing.png")).toBeUndefined();
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("keeps data across a restart and deletes it with its plugin, project or thread", () =>
    Effect.gen(function* () {
      const baseDir = yield* tempBaseDir;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const scopes = ["plugin", "project:p1", "thread:t1", "thread:t2"];
      yield* withStorage(baseDir, (storage) =>
        Effect.forEach(
          ["alpha", "beta"].flatMap((pluginId) =>
            scopes.map((scope) => [pluginId, scope] as const),
          ),
          ([pluginId, scope]) =>
            storage
              .handle(pluginId, "set", [scope, "k", { scope }])
              .pipe(Effect.andThen(storage.handle(pluginId, "writeFile", [scope, "f", "x"]))),
          { discard: true },
        ),
      );

      yield* withStorage(baseDir, (storage) =>
        Effect.gen(function* () {
          expect(yield* storage.handle("alpha", "get", ["thread:t1", "k"])).toEqual({
            scope: "thread:t1",
          });
          const served = yield* storage.filePath("alpha", "thread:t1", "f");
          expect(
            served?.startsWith(path.join(baseDir, "userdata", "plugin-storage", "alpha")),
          ).toBe(true);

          yield* storage.removeScope("thread:t1");
          yield* storage.removeScope("project:p1");
          for (const pluginId of ["alpha", "beta"]) {
            for (const scope of ["thread:t1", "project:p1"]) {
              expect(yield* storage.handle(pluginId, "get", [scope, "k"])).toBeUndefined();
              expect(yield* storage.handle(pluginId, "listFiles", [scope])).toEqual([]);
            }
            expect(yield* storage.handle(pluginId, "get", ["thread:t2", "k"])).toBeDefined();
            expect(yield* storage.handle(pluginId, "get", ["plugin", "k"])).toBeDefined();
          }
          expect(yield* fs.exists(served!)).toBe(false);

          yield* storage.removePlugin("alpha");
          expect(yield* storage.handle("alpha", "keys", ["thread:t2"])).toEqual([]);
          expect(yield* storage.handle("alpha", "keys", ["plugin"])).toEqual([]);
          expect(yield* fs.exists(path.join(baseDir, "userdata", "plugin-storage", "alpha"))).toBe(
            false,
          );
          expect(yield* storage.handle("beta", "get", ["plugin", "k"])).toEqual({
            scope: "plugin",
          });
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it("maps thread and project deletion events to the scope they delete", () => {
    const threadDeleted = {
      sequence: 1,
      commandId: null,
      event: { type: "thread.deleted", threadId: "t1" },
    } as unknown as ApplicationStoredEvent;
    const threadUpdated = {
      sequence: 2,
      commandId: null,
      event: { type: "thread.updated", threadId: "t1" },
    } as unknown as ApplicationStoredEvent;
    const projectDeleted = {
      sequence: 3,
      aggregateKind: "project",
      aggregateId: "p1",
      type: "project.deleted",
    } as unknown as ApplicationStoredEvent;
    expect(PluginStorage.deletedScopeOf(threadDeleted)).toBe("thread:t1");
    expect(PluginStorage.deletedScopeOf(threadUpdated)).toBeUndefined();
    expect(PluginStorage.deletedScopeOf(projectDeleted)).toBe("project:p1");
  });
});
