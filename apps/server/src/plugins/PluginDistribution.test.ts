import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { SourceControlProviderError, SourceControlProviderKind } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as Connectors from "./Connectors.ts";
import * as PluginDistribution from "./PluginDistribution.ts";
import * as PluginHost from "./PluginHost.ts";
import * as PluginMarketplace from "./pluginMarketplace.ts";
import * as PluginStorage from "./PluginStorage.ts";

const layerTest = Layer.effect(
  PluginDistribution.PluginDistribution,
  PluginDistribution.make(),
).pipe(
  Layer.provideMerge(Layer.effect(PluginHost.PluginHost, PluginHost.make())),
  Layer.provideMerge(ProcessRunner.layer),
  Layer.provideMerge(
    Connectors.layer.pipe(
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("offline")),
        ),
      ),
    ),
  ),
  Layer.provideMerge(PluginStorage.layer),
  // No GitLab here: publish has to fall back to the create-merge-request link.
  Layer.provideMerge(
    Layer.succeed(SourceControlProviderRegistry.SourceControlProviderRegistry, {
      resolveLink: () => Effect.undefined,
      get: () => Effect.die("No provider is registered in this fixture"),
      resolveHandle: () => Effect.die("No provider is registered in this fixture"),
      discover: Effect.succeed([]),
      resolve: ({ cwd }) =>
        Effect.fail(
          new SourceControlProviderError({
            provider: SourceControlProviderKind.make("gitlab"),
            operation: "createChangeRequest",
            cwd,
            detail: "No GitLab provider is signed in.",
          }),
        ),
    }),
  ),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-plugin-dist-test-" })),
  Layer.provideMerge(ServerSettings.layerTest({})),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const writeFiles = Effect.fn("writeFiles")(function* (
  root: string,
  files: Readonly<Record<string, string>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(root, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, contents);
  }
});

const manifest = (id: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id, name: id, description: "", version: "1.0.0", ...extra });

const zipOf = (files: Readonly<Record<string, string>>, symlink?: string) =>
  Stream.fromIterable([
    ...Object.entries(files).map(([name, contents]) => Zip.file(name, contents)),
    ...(symlink ? [Zip.file(symlink, "/etc/passwd")] : []),
  ]).pipe(
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.runCollect,
    Effect.map((chunks) => new Uint8Array(chunks.flatMap((chunk) => [...chunk]))),
    Effect.map((bytes) => (symlink ? markSymlink(bytes, symlink) : bytes)),
    Effect.orDie,
  );

// Encoders refuse to write symlinks, so set the entry's Unix mode in the central directory by hand.
const markSymlink = (bytes: Uint8Array, name: string) => {
  const view = new DataView(bytes.buffer);
  for (let offset = 0; offset + 46 < bytes.length; offset++) {
    if (view.getUint32(offset, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(offset + 28, true);
    const entry = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (entry !== name) continue;
    view.setUint16(offset + 4, (3 << 8) | 20, true);
    view.setUint32(offset + 38, (0o120777 << 16) >>> 0, true);
  }
  return bytes;
};

const zipPaths = (bytes: Uint8Array) =>
  Stream.make(bytes).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.mapEffect((entry) => Stream.runDrain(entry.body).pipe(Effect.as(entry.header))),
    Stream.runCollect,
    Effect.map((headers) =>
      headers.filter((header) => header.type === "File").map((header) => header.path),
    ),
    Effect.orDie,
  );

describe("PluginDistribution", () => {
  it.live(
    "round trips a plugin without secrets, asks before replacing, and keeps its storage",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { pluginsDir, connectorsDir } = yield* ServerConfig.ServerConfig;
        const distribution = yield* PluginDistribution.PluginDistribution;
        const storage = yield* PluginStorage.PluginStorage;
        const folder = path.join(pluginsDir, "board");
        yield* writeFiles(folder, {
          "plugin.json": manifest("board", { connectors: ["wiki"] }),
          "views/Board.tsx": "export default () => null;",
          "package.json": "{}",
          ".npmrc": "//registry/:_authToken=SECRET",
          ".env": "TOKEN=SECRET",
          "node_modules/dep/index.js": "SECRET",
        });
        yield* fs.symlink("/etc/hostname", path.join(folder, "link"));
        yield* writeFiles(path.join(connectorsDir, "wiki"), {
          "connector.json": JSON.stringify({
            id: "wiki",
            name: "Wiki",
            type: "api",
            baseUrl: "https://wiki.example",
            auth: { type: "token", header: "Authorization" },
          }),
          "SKILL.md": "notes",
        });
        yield* storage.handle("board", "set", ["plugin", "count", 3]);

        const exported = yield* distribution.exportZip("board");
        expect(exported.fileName).toBe("board-1.0.0.zip");
        expect((yield* zipPaths(exported.bytes)).toSorted()).toEqual([
          "board/connectors/wiki/SKILL.md",
          "board/connectors/wiki/connector.json",
          "board/package.json",
          "board/plugin.json",
          "board/views/Board.tsx",
        ]);

        const refused = yield* distribution
          .importZip(exported.bytes, { overwrite: false })
          .pipe(Effect.flip);
        expect(refused.reason).toBe("already-exists");

        yield* fs.remove(path.join(connectorsDir, "wiki"), { recursive: true });
        const imported = yield* distribution.importZip(exported.bytes, { overwrite: true });
        expect(imported).toEqual({ pluginId: "board", missingConnectors: ["wiki"] });
        expect(yield* fs.exists(path.join(folder, ".npmrc"))).toBe(false);
        expect(yield* fs.readFileString(path.join(folder, "views/Board.tsx"))).toContain("null");
        expect(yield* storage.handle("board", "get", ["plugin", "count"])).toBe(3);

        yield* distribution.addConnector({ pluginId: "board", connectorId: "wiki" });
        expect(yield* fs.readFileString(path.join(connectorsDir, "wiki", "SKILL.md"))).toBe(
          "notes",
        );
        const noCopy = yield* distribution
          .addConnector({ pluginId: "board", connectorId: "jira" })
          .pipe(Effect.flip);
        expect(noCopy.reason).toBe("no-connector-copy");
      }).pipe(Effect.provide(layerTest)),
  );

  it.live("rejects zips with path traversal, symlinks or no plugin.json", () =>
    Effect.gen(function* () {
      const distribution = yield* PluginDistribution.PluginDistribution;
      const importReason = (bytes: Uint8Array) =>
        distribution.importZip(bytes, { overwrite: true }).pipe(
          Effect.flip,
          Effect.map((error) => `${error.reason}: ${error.detail}`),
        );
      const plugin = { "evil/plugin.json": manifest("evil") };
      expect(
        yield* importReason(yield* zipOf({ ...plugin, "evil/../../escape.txt": "x" })),
      ).toMatch(/^invalid-package: /);
      expect(yield* importReason(yield* zipOf(plugin, "evil/link"))).toBe(
        "invalid-package: evil/link is a symlink",
      );
      expect(yield* importReason(yield* zipOf({ "readme.txt": "x" }))).toBe(
        "invalid-package: no plugin.json in the zip",
      );
      expect(PluginDistribution.unsafeZipEntryName("a/../../b")).toBeDefined();
      expect(PluginDistribution.unsafeZipEntryName("C:/x")).toBeDefined();
      expect(PluginDistribution.unsafeZipEntryName("a\\b")).toBeDefined();
      expect(PluginDistribution.unsafeZipEntryName("a/b.ts")).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("runs npm ci for dependencies and shows npm's output on the plugin when it fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      const distribution = yield* PluginDistribution.PluginDistribution;
      const host = yield* PluginHost.PluginHost;

      // A local dependency, so npm ci needs no registry.
      const linked = yield* zipOf({
        "plugin.json": manifest("linked"),
        "package.json": JSON.stringify({
          name: "linked",
          version: "1.0.0",
          dependencies: { dep: "file:dep" },
        }),
        "package-lock.json": JSON.stringify({
          name: "linked",
          version: "1.0.0",
          lockfileVersion: 3,
          requires: true,
          packages: {
            "": { name: "linked", version: "1.0.0", dependencies: { dep: "file:dep" } },
            dep: { version: "1.0.0" },
            "node_modules/dep": { resolved: "dep", link: true },
          },
        }),
        "dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
      });
      const installed = yield* distribution.importZip(linked, { overwrite: false });
      expect(installed.npmError).toBeUndefined();
      expect(yield* fs.exists(path.join(pluginsDir, "linked", "node_modules", "dep"))).toBe(true);

      const unlocked = yield* zipOf({
        "plugin.json": manifest("unlocked"),
        "package.json": JSON.stringify({ name: "unlocked", dependencies: { "left-pad": "1.3.0" } }),
      });
      const failed = yield* distribution.importZip(unlocked, { overwrite: false });
      expect(failed.npmError).toContain("npm ci --omit=dev --ignore-scripts failed");
      expect(failed.npmError).toContain("package-lock.json");
      const listed = (yield* host.list()).find((plugin) => plugin.id === "unlocked");
      expect(listed?.error).toBe(failed.npmError);
    }).pipe(Effect.provide(layerTest)),
  );
});

const run = Effect.fn("run")(function* (args: ReadonlyArray<string>, cwd: string) {
  const processes = yield* ProcessRunner.ProcessRunner;
  const result = yield* processes.run({
    command: "git",
    args: ["-c", "user.name=Author", "-c", "user.email=author@example.com", ...args],
    cwd,
  });
  if (result.code !== 0) return yield* Effect.die(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
});

describe("PluginDistribution marketplace", () => {
  it.live(
    "publishes, installs, offers updates and rollbacks from main, and survives an unreachable marketplace",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { pluginsDir } = yield* ServerConfig.ServerConfig;
        const distribution = yield* PluginDistribution.PluginDistribution;
        const storage = yield* PluginStorage.PluginStorage;
        const host = yield* PluginHost.PluginHost;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-marketplace-" });
        const bare = path.join(root, "marketplace.git");
        yield* run(["init", "--bare", "-b", "main", bare], root);

        const notSet = yield* distribution
          .marketplace({ action: "install", pluginId: "board" })
          .pipe(Effect.flip);
        expect(notSet.reason).toBe("no-marketplace");
        yield* distribution.marketplace({ action: "set", url: bare });

        // A kept plugin with a local dependency, so npm ci runs without a registry.
        yield* writeFiles(path.join(pluginsDir, "board"), {
          "plugin.json": manifest("board", { description: "Team board" }),
          "views/Board.tsx": "export default () => 'v1';",
          ".npmrc": "//registry/:_authToken=SECRET",
          "package.json": JSON.stringify({ name: "board", dependencies: { dep: "file:dep" } }),
          "package-lock.json": JSON.stringify({
            name: "board",
            lockfileVersion: 3,
            requires: true,
            packages: {
              "": { name: "board", dependencies: { dep: "file:dep" } },
              dep: { version: "1.0.0" },
              "node_modules/dep": { resolved: "dep", link: true },
            },
          }),
          "dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
        });

        const first = yield* distribution.marketplace({ action: "publish", pluginId: "board" });
        expect(first.published).toEqual({
          branch: "publish/board-1.0.0",
          version: "1.0.0",
          mergeRequestOpened: false,
          mergeRequestError: expect.stringContaining("No GitLab provider"),
        });
        // Merge the "merge request" on the marketplace.
        const clone = path.join(root, "clone");
        yield* run(["clone", bare, clone], root);
        yield* run(["checkout", "-B", "main", "origin/publish/board-1.0.0"], clone);
        yield* run(["push", "origin", "main"], clone);
        expect(yield* fs.exists(path.join(clone, "plugins/board/.npmrc"))).toBe(false);
        const listed = JSON.parse(yield* fs.readFileString(path.join(clone, "marketplace.json")));
        expect(listed.plugins).toEqual([
          { name: "board", source: "./plugins/board", description: "Team board" },
        ]);

        const same = yield* distribution
          .marketplace({ action: "publish", pluginId: "board" })
          .pipe(Effect.flip);
        expect(same.reason).toBe("same-version");

        // The kept plugin is local, so installing over it needs overwrite.
        const local = yield* distribution
          .marketplace({ action: "install", pluginId: "board" })
          .pipe(Effect.flip);
        expect(local.reason).toBe("already-exists");
        const installed = yield* distribution.marketplace({
          action: "install",
          pluginId: "board",
          overwrite: true,
        });
        expect(installed.installed?.[0]?.npmError).toBeUndefined();
        expect(yield* fs.exists(path.join(pluginsDir, "board/node_modules/dep"))).toBe(true);
        expect(installed.status.installed).toEqual(["board"]);
        expect(installed.status.plugins).toEqual([
          { id: "board", description: "Team board", version: "1.0.0" },
        ]);
        yield* storage.handle("board", "set", ["plugin", "count", 7]);

        // Another author's 1.1.0 merges to main.
        yield* writeFiles(path.join(clone, "plugins/board"), {
          "plugin.json": manifest("board", { description: "Team board", version: "1.1.0" }),
          "views/Board.tsx": "export default () => 'v2';",
        });
        yield* run(["commit", "-am", "board 1.1.0"], clone);
        yield* run(["push", "origin", "main"], clone);

        const checked = yield* distribution.marketplace({ action: "check" });
        expect(checked.status.updates).toEqual({
          board: { installed: "1.0.0", available: "1.1.0", rollback: false },
        });
        const updated = yield* distribution.marketplace({ action: "update" });
        expect(updated.status.updates).toEqual({});
        expect(yield* fs.readFileString(path.join(pluginsDir, "board/views/Board.tsx"))).toContain(
          "v2",
        );
        expect(yield* storage.handle("board", "get", ["plugin", "count"])).toBe(7);

        // Reverting it on main is a rollback; updating installs 1.0.0 again.
        yield* run(["revert", "--no-edit", "HEAD"], clone);
        yield* run(["push", "origin", "main"], clone);
        const reverted = yield* distribution.marketplace({ action: "check" });
        expect(reverted.status.updates).toEqual({
          board: { installed: "1.1.0", available: "1.0.0", rollback: true },
        });
        yield* distribution.marketplace({ action: "update", pluginId: "board" });
        expect(yield* fs.readFileString(path.join(pluginsDir, "board/views/Board.tsx"))).toContain(
          "v1",
        );
        expect(yield* storage.handle("board", "get", ["plugin", "count"])).toBe(7);

        // An unreachable marketplace says so and leaves installed plugins alone.
        yield* fs.remove(bare, { recursive: true });
        const unreachable = yield* distribution.marketplace({ action: "check" }).pipe(Effect.flip);
        expect(unreachable.reason).toBe("marketplace-unreachable");
        const { status } = yield* distribution.marketplace({ action: "status" });
        expect(status.error).toContain("Could not reach the marketplace");
        expect(status.plugins.map((plugin) => plugin.id)).toEqual(["board"]);
        const board = (yield* host.list()).find((plugin) => plugin.id === "board");
        expect(board?.error).toBeUndefined();
        expect(board?.manifest?.version).toBe("1.0.0");
      }).pipe(Effect.provide(layerTest)),
  );

  it("builds GitLab's create-merge-request link without credentials", () => {
    const link = (remote: string) =>
      PluginMarketplace.createMergeRequestUrl(
        PluginMarketplace.redactUrl(remote),
        "publish/board-1.1.0",
      );
    const expected =
      "https://gitlab.corp/tools/plugins/-/merge_requests/new?merge_request%5Bsource_branch%5D=publish%2Fboard-1.1.0&merge_request%5Btarget_branch%5D=main";
    expect(link("https://user:token@gitlab.corp/tools/plugins.git")).toBe(expected);
    expect(link("git@gitlab.corp:tools/plugins.git")).toBe(expected);
    expect(link("ssh://git@gitlab.corp:2222/tools/plugins.git")).toBe(expected);
    expect(link("/srv/plugins.git")).toBeUndefined();
    expect(link("C:\\plugins")).toBeUndefined();
  });

  it("compares versions so a downgrade reads as a rollback", () => {
    expect(PluginMarketplace.compareVersions("1.10.0", "1.9.0")).toBe(1);
    expect(PluginMarketplace.compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(PluginMarketplace.compareVersions("1.0.0-beta", "1.0.0")).toBe(-1);
    expect(PluginMarketplace.compareVersions("2.0.0", "10.0.0")).toBe(-1);
  });
});
