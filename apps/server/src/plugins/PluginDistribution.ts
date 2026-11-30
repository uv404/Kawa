import {
  CONNECTOR_DEFINITION_FILE_NAME,
  PLUGIN_MANIFEST_FILE_NAME,
  PLUGIN_ZIP_MAX_BYTES,
  PluginDistributionError,
  PluginManifestFromJson,
  type PluginAddConnectorInput,
  type PluginInstallResult,
  type PluginManifest,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import { openZipArchive } from "../zipArchive.ts";
import * as Connectors from "./Connectors.ts";
import * as PluginHost from "./PluginHost.ts";

export class PluginDistribution extends Context.Service<
  PluginDistribution,
  {
    /** A kept plugin as a zip: never `node_modules`, dot files (`.npmrc`, `.env`, `.git`) or symlinks. */
    readonly exportZip: (
      pluginId: string,
    ) => Effect.Effect<
      { readonly fileName: string; readonly bytes: Uint8Array },
      PluginDistributionError
    >;
    /** Installs a plugin from an untrusted zip, with the same steps as `installFolder`. */
    readonly importZip: (
      bytes: Uint8Array,
      options: { readonly overwrite: boolean },
    ) => Effect.Effect<PluginInstallResult, PluginDistributionError>;
    /**
     * Copies a plugin folder in (no `node_modules` or dot files), runs `npm ci` when it has
     * dependencies, then replaces the kept plugin with that id (only with `overwrite`); its storage
     * stays. `fromMarketplace` is recorded in server settings.
     */
    readonly installFolder: (
      folder: string,
      options: { readonly overwrite: boolean; readonly fromMarketplace: boolean },
    ) => Effect.Effect<PluginInstallResult, PluginDistributionError>;
    /** "Add it": adds a connector this machine lacks from the plugin's copy of it. */
    readonly addConnector: (
      input: PluginAddConnectorInput,
    ) => Effect.Effect<void, PluginDistributionError>;
  }
>()("t3/plugins/PluginDistribution") {}

const decodeManifest = Schema.decodeEffect(PluginManifestFromJson);
const PackageDependencies = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }),
);
const decodePackage = Schema.decodeEffect(PackageDependencies);

const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ZIP_MAX_ENTRIES = 5_000;
const ZIP_MAX_UNPACKED_BYTES = 200 * 1024 * 1024;
const NPM_TIMEOUT = Duration.minutes(10);
const NPM_OUTPUT_MAX = 8_000;
// shortcut: name-based; a credential saved under another name in a plugin folder would be exported.
const isPackaged = (name: string) =>
  !name.startsWith(".") && name !== "node_modules" && name !== "__MACOSX";
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

const concatBytes = (chunks: Iterable<Uint8Array>) => {
  const list = [...chunks];
  const joined = new Uint8Array(list.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of list) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
};

/** Why a zip entry name is unsafe to extract, or undefined when it is a plain relative path. */
export const unsafeZipEntryName = (name: string): string | undefined => {
  if (name.includes("\0") || name.includes("\\")) return "has a backslash or NUL";
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) return "is an absolute path";
  if (name.split("/").some((segment) => segment === "..")) return "leaves the plugin folder";
  return undefined;
};

export const make = Effect.fn("PluginDistribution.make")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const host = yield* PluginHost.PluginHost;
  const connectors = yield* Connectors.Connectors;
  const processes = yield* ProcessRunner.ProcessRunner;

  const fail = (pluginId: string, reason: PluginDistributionError["reason"]) => (cause?: unknown) =>
    new PluginDistributionError({
      pluginId,
      reason,
      ...(cause === undefined ? {} : { detail: String(cause).slice(0, 2_000) }),
    });

  /** Relative paths of every packaged file; symlinks are skipped, never followed. */
  const packagedFiles: (root: string, relative?: string) => Effect.Effect<ReadonlyArray<string>> =
    Effect.fn("PluginDistribution.packagedFiles")(function* (root: string, relative = "") {
      const names = yield* fs
        .readDirectory(path.join(root, relative))
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      const nested = yield* Effect.forEach(
        names.filter(isPackaged).toSorted(),
        (name) =>
          Effect.gen(function* () {
            const child = relative === "" ? name : `${relative}/${name}`;
            const info = yield* fs.lstat(path.join(root, child)).pipe(Effect.option);
            if (info._tag === "None") return [];
            if (info.value.type === "Directory") return yield* packagedFiles(root, child);
            return info.value.type === "File" ? [child] : [];
          }),
        { concurrency: 8 },
      );
      return nested.flat();
    });

  const readManifest = (folder: string, pluginId: string) =>
    fs.readFileString(path.join(folder, PLUGIN_MANIFEST_FILE_NAME)).pipe(
      Effect.mapError(fail(pluginId, "invalid-package")),
      Effect.flatMap((raw) =>
        decodeManifest(raw).pipe(Effect.mapError(fail(pluginId, "invalid-package"))),
      ),
    );

  const exportZip = Effect.fn("PluginDistribution.exportZip")(function* (pluginId: string) {
    if (!KEBAB_ID.test(pluginId)) return yield* fail(pluginId, "not-found")();
    const folder = path.join(config.pluginsDir, pluginId);
    const manifest = yield* readManifest(folder, pluginId).pipe(
      Effect.mapError(() => fail(pluginId, "not-found")()),
    );
    const entries: Array<Zip.ContentEntry> = [];
    const files = yield* packagedFiles(folder);
    for (const file of files) {
      const contents = yield* fs
        .readFile(path.join(folder, file))
        .pipe(Effect.mapError(fail(pluginId, "write-failed")));
      entries.push(Zip.file(`${pluginId}/${file}`, contents));
    }
    // A connector the plugin names travels as a copy, so "Add it" works on the other machine.
    for (const connectorId of manifest.connectors ?? []) {
      const copy = `connectors/${connectorId}/${CONNECTOR_DEFINITION_FILE_NAME}`;
      if (files.includes(copy)) continue;
      const own = path.join(config.connectorsDir, connectorId);
      for (const name of [CONNECTOR_DEFINITION_FILE_NAME, "SKILL.md"]) {
        const contents = yield* fs.readFile(path.join(own, name)).pipe(Effect.option);
        if (contents._tag === "Some") {
          entries.push(Zip.file(`${pluginId}/connectors/${connectorId}/${name}`, contents.value));
        }
      }
    }
    const chunks = yield* Stream.fromIterable(entries).pipe(
      Stream.pipeThroughChannel(Zip.encode()),
      Stream.runCollect,
      Effect.mapError(fail(pluginId, "write-failed")),
    );
    const bytes = concatBytes(chunks);
    if (bytes.byteLength > PLUGIN_ZIP_MAX_BYTES) {
      return yield* fail(
        pluginId,
        "invalid-package",
      )(`the zip is over ${PLUGIN_ZIP_MAX_BYTES} bytes`);
    }
    return { fileName: `${pluginId}-${manifest.version}.zip`, bytes };
  });

  /** npm's output when `npm ci` fails; undefined when it succeeds or there is nothing to install. */
  const installDependencies = Effect.fn("PluginDistribution.installDependencies")(function* (
    folder: string,
  ) {
    const raw = yield* fs.readFileString(path.join(folder, "package.json")).pipe(Effect.option);
    if (raw._tag === "None") return undefined;
    const pkg = yield* decodePackage(raw.value).pipe(Effect.option);
    if (pkg._tag === "Some" && Object.keys(pkg.value.dependencies ?? {}).length === 0) {
      return undefined;
    }
    if (
      yield* fs.exists(path.join(folder, "node_modules")).pipe(Effect.orElseSucceed(() => false))
    ) {
      return undefined;
    }
    // The user's own npm and .npmrc (their registry); scripts never run.
    const result = yield* processes
      .run({
        command: "npm",
        args: ["ci", "--omit=dev", "--ignore-scripts"],
        cwd: folder,
        timeout: NPM_TIMEOUT,
        outputMode: "truncate",
        maxOutputBytes: 1024 * 1024,
      })
      .pipe(Effect.result);
    if (result._tag === "Failure") return `npm ci could not run: ${result.failure.message}`;
    if (result.success.code === 0 && !result.success.timedOut) return undefined;
    const output = `${result.success.stdout}\n${result.success.stderr}`.trim();
    return `npm ci --omit=dev --ignore-scripts failed${result.success.timedOut ? " (timed out)" : ""}:\n${
      output.length > NPM_OUTPUT_MAX ? `…${output.slice(-NPM_OUTPUT_MAX)}` : output
    }`;
  });

  const missingConnectors = (manifest: PluginManifest) =>
    Effect.filter(manifest.connectors ?? [], (id) =>
      fs.exists(path.join(config.connectorsDir, id, CONNECTOR_DEFINITION_FILE_NAME)).pipe(
        Effect.map((exists) => !exists),
        Effect.orElseSucceed(() => true),
      ),
    );

  const recordOrigin = Effect.fn("PluginDistribution.recordOrigin")(function* (
    pluginId: string,
    fromMarketplace: boolean,
  ) {
    const { plugins } = yield* settings.getSettings;
    const record = Object.hasOwn(plugins.installed, pluginId)
      ? plugins.installed[pluginId]
      : undefined;
    // A folder with no record is local and on, so a local install needs none.
    if ((record?.fromMarketplace ?? false) === fromMarketplace) return;
    yield* settings.updateSettings({
      plugins: { installed: { [pluginId]: { enabled: true, ...record, fromMarketplace } } },
    });
  });

  /** Moves a staged plugin folder into place; the staging folder is in `pluginsDir` so it renames. */
  const installStaged = Effect.fn("PluginDistribution.installStaged")(function* (
    staged: string,
    options: { readonly overwrite: boolean; readonly fromMarketplace: boolean },
  ) {
    const manifest = yield* readManifest(staged, "plugin");
    const pluginId = manifest.id;
    if (
      !options.overwrite &&
      (yield* fs
        .exists(path.join(config.pluginsDir, pluginId))
        .pipe(Effect.orElseSucceed(() => false)))
    ) {
      return yield* fail(pluginId, "already-exists")();
    }
    const npmError = yield* installDependencies(staged);
    yield* host
      .install({
        folder: staged,
        pluginId,
        overwrite: options.overwrite,
        ...(npmError === undefined ? {} : { installError: npmError }),
      })
      .pipe(
        Effect.mapError((error) =>
          fail(
            pluginId,
            error.reason === "already-exists" ? "already-exists" : "write-failed",
          )(error.detail),
        ),
      );
    yield* recordOrigin(pluginId, options.fromMarketplace).pipe(
      Effect.mapError(fail(pluginId, "write-failed")),
    );
    return {
      pluginId,
      missingConnectors: yield* missingConnectors(manifest),
      ...(npmError === undefined ? {} : { npmError }),
    } satisfies PluginInstallResult;
  });

  const stagingFolder = fs.makeDirectory(config.pluginsDir, { recursive: true }).pipe(
    // A dot folder: the plugin watcher and list skip it.
    Effect.andThen(
      fs.makeTempDirectoryScoped({ directory: config.pluginsDir, prefix: ".import-" }),
    ),
    Effect.mapError(fail("plugin", "write-failed")),
  );

  const installFolder = Effect.fn("PluginDistribution.installFolder")(function* (
    folder: string,
    options: { readonly overwrite: boolean; readonly fromMarketplace: boolean },
  ) {
    const staged = path.join(yield* stagingFolder, "plugin");
    for (const file of yield* packagedFiles(folder)) {
      const target = path.join(staged, file);
      yield* fs
        .makeDirectory(path.dirname(target), { recursive: true })
        .pipe(
          Effect.andThen(fs.copyFile(path.join(folder, file), target)),
          Effect.mapError(fail("plugin", "write-failed")),
        );
    }
    return yield* installStaged(staged, options);
  }, Effect.scoped);

  const importZip = Effect.fn("PluginDistribution.importZip")(function* (
    bytes: Uint8Array,
    options: { readonly overwrite: boolean },
  ) {
    const invalid = fail("plugin", "invalid-package");
    if (bytes.byteLength > PLUGIN_ZIP_MAX_BYTES) {
      return yield* invalid(`the zip is over ${PLUGIN_ZIP_MAX_BYTES} bytes`);
    }
    const staging = yield* stagingFolder;
    const zipFile = path.join(staging, "upload.zip");
    yield* fs.writeFile(zipFile, bytes).pipe(Effect.mapError(fail("plugin", "write-failed")));
    const unpacked = path.join(staging, "unpacked");
    const archive = yield* openZipArchive(zipFile, (detail) => invalid(detail));
    if (archive.entryCount > ZIP_MAX_ENTRIES) {
      return yield* invalid(`more than ${ZIP_MAX_ENTRIES} files`);
    }
    let unpackedBytes = 0;
    while (true) {
      const entry = yield* archive.next;
      if (entry === null) break;
      const name = entry.fileName;
      const unsafe = unsafeZipEntryName(name);
      if (unsafe !== undefined) return yield* invalid(`${name} ${unsafe}`);
      if (((entry.externalFileAttributes >>> 16) & S_IFMT) === S_IFLNK) {
        return yield* invalid(`${name} is a symlink`);
      }
      // Dot files (a zip's own .npmrc would replace the user's registry) and node_modules stay out.
      if (!name.split("/").filter(Boolean).every(isPackaged)) continue;
      if (name.endsWith("/")) continue;
      unpackedBytes += entry.uncompressedSize;
      if (unpackedBytes > ZIP_MAX_UNPACKED_BYTES) {
        return yield* invalid(`unpacks to more than ${ZIP_MAX_UNPACKED_BYTES} bytes`);
      }
      const target = path.join(unpacked, ...name.split("/"));
      yield* fs
        .makeDirectory(path.dirname(target), { recursive: true })
        .pipe(Effect.mapError(fail("plugin", "write-failed")));
      const contents = yield* Effect.scoped(
        archive.streamEntry(entry).pipe(
          Effect.flatMap((readable) =>
            Effect.tryPromise({
              try: async () => {
                const chunks: Array<Uint8Array> = [];
                for await (const chunk of readable) chunks.push(chunk as Uint8Array);
                return concatBytes(chunks);
              },
              catch: (cause) => invalid(cause),
            }),
          ),
        ),
      );
      yield* fs.writeFile(target, contents).pipe(Effect.mapError(fail("plugin", "write-failed")));
    }
    // plugin.json at the top, or in the zip's single top folder (how export writes it).
    const top = yield* fs
      .readDirectory(unpacked)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const root = top.includes(PLUGIN_MANIFEST_FILE_NAME)
      ? unpacked
      : top.length === 1
        ? path.join(unpacked, top[0]!)
        : undefined;
    if (
      root === undefined ||
      !(yield* fs
        .exists(path.join(root, PLUGIN_MANIFEST_FILE_NAME))
        .pipe(Effect.orElseSucceed(() => false)))
    ) {
      return yield* invalid(`no ${PLUGIN_MANIFEST_FILE_NAME} in the zip`);
    }
    return yield* installStaged(root, { overwrite: options.overwrite, fromMarketplace: false });
  }, Effect.scoped);

  const addConnector = Effect.fn("PluginDistribution.addConnector")(function* ({
    pluginId,
    connectorId,
  }: PluginAddConnectorInput) {
    if (!KEBAB_ID.test(pluginId) || !KEBAB_ID.test(connectorId)) {
      return yield* fail(pluginId, "not-found")();
    }
    yield* connectors
      .add(connectorId, path.join(config.pluginsDir, pluginId, "connectors", connectorId))
      .pipe(
        Effect.mapError((error) =>
          error.reason === "not-found"
            ? fail(pluginId, "no-connector-copy")(connectorId)
            : fail(pluginId, "write-failed")(error.message),
        ),
      );
  });

  return PluginDistribution.of({ exportZip, importZip, installFolder, addConnector });
});

export const layer = Layer.effect(PluginDistribution, make()).pipe(Layer.provide(Connectors.layer));
