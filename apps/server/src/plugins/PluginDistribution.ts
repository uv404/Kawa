import {
  CONNECTOR_DEFINITION_FILE_NAME,
  PLUGIN_MANIFEST_FILE_NAME,
  PLUGIN_ZIP_MAX_BYTES,
  PluginDistributionError,
  PluginManifestFromJson,
  type PluginAddConnectorInput,
  type PluginInstallResult,
  type PluginManifest,
  type PluginMarketplaceAction,
  type PluginMarketplaceEntry,
  type PluginMarketplaceResult,
  type PluginMarketplaceStatus,
  type PluginMarketplaceUpdate,
  type PluginPublishResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";

import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import { openZipArchive } from "../zipArchive.ts";
import * as Connectors from "./Connectors.ts";
import * as PluginHost from "./PluginHost.ts";
import {
  compareVersions,
  createMergeRequestUrl,
  MARKETPLACE_BRANCH,
  MARKETPLACE_FILE_NAME,
  MarketplaceFileFromJson,
  redactUrl,
} from "./pluginMarketplace.ts";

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
    /**
     * The team marketplace, a git repo whose main is current: install, update (to main's version
     * in either direction), publish (a `publish/<id>-<version>` branch and a merge request).
     */
    readonly marketplace: (
      action: PluginMarketplaceAction,
    ) => Effect.Effect<PluginMarketplaceResult, PluginDistributionError>;
    /** The marketplace status now and after each check, install, update or publish. */
    readonly marketplaceChanges: Stream.Stream<PluginMarketplaceStatus>;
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

const GIT_TIMEOUT = Duration.minutes(3);
const decodeMarketplaceFile = Schema.decodeEffect(MarketplaceFileFromJson);
const decodeJsonObject = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const encodeJsonPretty = Schema.encodeEffect(
  fromJsonStringPretty(Schema.Record(Schema.String, Schema.Unknown)),
);

export const make = Effect.fn("PluginDistribution.make")(function* (
  options: {
    /** How often main is fetched to find updates; the first check runs at start. */
    readonly checkEvery?: Duration.Input;
  } = {},
) {
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const host = yield* PluginHost.PluginHost;
  const connectors = yield* Connectors.Connectors;
  const processes = yield* ProcessRunner.ProcessRunner;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;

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

  const checkoutDir = `${config.pluginCacheDir}-marketplace`;
  const gitLock = yield* Semaphore.make(1);
  const statusChanged = yield* PubSub.sliding<void>(1);
  let lastGood: Pick<PluginMarketplaceStatus, "plugins" | "checkedAt"> & { readonly url?: string } =
    { plugins: [] };
  let lastError: string | undefined;

  const marketplaceUrl = settings.getSettings.pipe(
    Effect.map(({ plugins }) => plugins.marketplace),
    Effect.orElseSucceed(() => undefined),
  );

  const git = Effect.fn("PluginDistribution.git")(function* (
    args: ReadonlyArray<string>,
    url: string,
    cwd = checkoutDir,
  ) {
    const redact = (text: string) => text.replaceAll(url, redactUrl(url));
    // The user's own git and credential helper; never wait on a terminal prompt.
    const result = yield* processes
      .run({
        command: "git",
        args,
        cwd,
        timeout: GIT_TIMEOUT,
        env: { GIT_TERMINAL_PROMPT: "0" },
        outputMode: "truncate",
        maxOutputBytes: 256 * 1024,
      })
      .pipe(Effect.mapError((error) => fail("marketplace", "git-failed")(redact(error.message))));
    if (result.code !== 0 || result.timedOut) {
      return yield* fail(
        "marketplace",
        "git-failed",
      )(redact(`git ${args[0]}: ${(result.stderr || result.stdout).trim()}`));
    }
    return result.stdout.trim();
  });

  /** Clones or fetches the marketplace and checks out main; false when main does not exist yet. */
  const sync = Effect.fn("PluginDistribution.sync")(function* (url: string) {
    const origin = yield* git(["remote", "get-url", "origin"], url).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const unreachable = (error: PluginDistributionError) =>
      fail("marketplace", "marketplace-unreachable")(`${redactUrl(url)}: ${error.detail ?? ""}`);
    if (origin !== url) {
      yield* fs.remove(checkoutDir, { recursive: true }).pipe(Effect.ignore);
      yield* fs
        .makeDirectory(path.dirname(checkoutDir), { recursive: true })
        .pipe(Effect.mapError(fail("marketplace", "write-failed")));
      yield* git(["clone", "--no-checkout", url, checkoutDir], url, path.dirname(checkoutDir)).pipe(
        Effect.mapError(unreachable),
      );
    } else {
      yield* git(["fetch", "--prune", "origin"], url).pipe(Effect.mapError(unreachable));
    }
    const hasMain = yield* git(["rev-parse", "--verify", `origin/${MARKETPLACE_BRANCH}`], url).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (hasMain) {
      yield* git(["checkout", "-f", "-B", MARKETPLACE_BRANCH, `origin/${MARKETPLACE_BRANCH}`], url);
      yield* git(["clean", "-ffdx"], url);
    }
    return hasMain;
  });

  /** A source folder from marketplace.json, refused when it leaves the checkout. */
  const sourceFolder = (source: string) => {
    const folder = path.resolve(checkoutDir, source);
    const relative = path.relative(checkoutDir, folder);
    return relative === "" || relative.startsWith("..") || path.isAbsolute(relative)
      ? undefined
      : folder;
  };

  const readEntries = Effect.fn("PluginDistribution.readEntries")(function* (hasMain: boolean) {
    if (!hasMain) return [];
    const raw = yield* fs
      .readFileString(path.join(checkoutDir, MARKETPLACE_FILE_NAME))
      .pipe(Effect.option);
    if (raw._tag === "None") return [];
    const file = yield* decodeMarketplaceFile(raw.value).pipe(
      Effect.mapError(fail("marketplace", "invalid-package")),
    );
    return yield* Effect.forEach(file.plugins, (plugin) =>
      Effect.gen(function* () {
        const folder = sourceFolder(plugin.source);
        const manifest =
          folder === undefined || !KEBAB_ID.test(plugin.name)
            ? undefined
            : yield* readManifest(folder, plugin.name).pipe(Effect.option);
        return {
          id: plugin.name,
          description: plugin.description ?? "",
          ...(manifest?._tag === "Some" ? { version: manifest.value.version } : {}),
          folder,
        };
      }),
    );
  });

  const localVersion = (pluginId: string) =>
    readManifest(path.join(config.pluginsDir, pluginId), pluginId).pipe(
      Effect.map((manifest) => manifest.version),
      Effect.option,
    );

  const status = Effect.fn("PluginDistribution.status")(function* () {
    const url = yield* marketplaceUrl;
    const { plugins } = yield* settings.getSettings.pipe(
      Effect.orElseSucceed(() => ({ plugins: { installed: {} } })),
    );
    const installed = Object.entries(plugins.installed)
      .filter(([, record]) => record?.fromMarketplace === true)
      .map(([id]) => id)
      .toSorted();
    const current = url !== undefined && lastGood.url === url;
    const entries = current ? lastGood.plugins : [];
    const updates: Record<string, PluginMarketplaceUpdate> = {};
    for (const id of installed) {
      const available = entries.find((entry) => entry.id === id)?.version;
      const local = yield* localVersion(id);
      if (available === undefined || local._tag === "None" || available === local.value) continue;
      updates[id] = {
        installed: local.value,
        available,
        rollback: compareVersions(available, local.value) < 0,
      };
    }
    return {
      ...(url === undefined ? {} : { url: redactUrl(url) }),
      ...(current && lastGood.checkedAt ? { checkedAt: lastGood.checkedAt } : {}),
      ...(url !== undefined && lastError !== undefined ? { error: lastError } : {}),
      plugins: entries,
      installed,
      updates,
    } satisfies PluginMarketplaceStatus;
  });

  const requireUrl = marketplaceUrl.pipe(
    Effect.filterOrFail(
      (url): url is string => url !== undefined,
      () => fail("marketplace", "no-marketplace")(),
    ),
  );

  /** Fetches main and remembers its plugins; a failure keeps the last good list and says why. */
  const refresh = Effect.fn("PluginDistribution.refresh")(function* (url: string) {
    const result = yield* sync(url).pipe(Effect.flatMap(readEntries), Effect.result);
    if (result._tag === "Failure") {
      lastError = result.failure.message;
      PubSub.publishUnsafe(statusChanged, undefined);
      return yield* result.failure;
    }
    lastError = undefined;
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    lastGood = {
      url,
      checkedAt,
      plugins: result.success.map(({ folder: _folder, ...entry }): PluginMarketplaceEntry => entry),
    };
    PubSub.publishUnsafe(statusChanged, undefined);
    return result.success;
  });

  const check = Effect.fn("PluginDistribution.check")(function* () {
    const url = yield* marketplaceUrl;
    if (url === undefined) return;
    yield* refresh(url);
  }, gitLock.withPermits(1));

  const installFromMain = Effect.fn("PluginDistribution.installFromMain")(function* (
    entries: ReadonlyArray<PluginMarketplaceEntry & { readonly folder: string | undefined }>,
    pluginId: string,
    overwrite: boolean,
  ) {
    const entry = entries.find((candidate) => candidate.id === pluginId);
    if (entry?.folder === undefined) {
      return yield* fail(pluginId, "not-found")("not on the marketplace's main branch");
    }
    const result = yield* installFolder(entry.folder, { overwrite, fromMarketplace: true });
    if (result.pluginId !== pluginId) {
      return yield* fail(
        pluginId,
        "invalid-package",
      )(`its plugin.json says id "${result.pluginId}"`);
    }
    return result;
  });

  const isFromMarketplace = (pluginId: string) =>
    settings.getSettings.pipe(
      Effect.map(
        ({ plugins }) =>
          Object.hasOwn(plugins.installed, pluginId) &&
          plugins.installed[pluginId]?.fromMarketplace === true,
      ),
      Effect.orElseSucceed(() => false),
    );

  const publish = Effect.fn("PluginDistribution.publish")(function* (
    url: string,
    pluginId: string,
  ) {
    if (!KEBAB_ID.test(pluginId)) return yield* fail(pluginId, "not-found")();
    const folder = path.join(config.pluginsDir, pluginId);
    const manifest = yield* readManifest(folder, pluginId).pipe(
      Effect.mapError(() => fail(pluginId, "not-found")()),
    );
    const hasMain = yield* sync(url);
    const onMain = (yield* readEntries(hasMain)).find((entry) => entry.id === pluginId);
    if (onMain?.version === manifest.version) {
      return yield* fail(pluginId, "same-version")(manifest.version);
    }
    const branch = `publish/${pluginId}-${manifest.version}`;
    yield* git(
      hasMain
        ? ["checkout", "-f", "-B", branch, `origin/${MARKETPLACE_BRANCH}`]
        : ["checkout", "-f", "--orphan", branch],
      url,
    );
    const target = path.join(checkoutDir, "plugins", pluginId);
    yield* fs.remove(target, { recursive: true }).pipe(Effect.ignore);
    for (const file of yield* packagedFiles(folder)) {
      const to = path.join(target, file);
      yield* fs
        .makeDirectory(path.dirname(to), { recursive: true })
        .pipe(
          Effect.andThen(fs.copyFile(path.join(folder, file), to)),
          Effect.mapError(fail(pluginId, "write-failed")),
        );
    }
    // Edit marketplace.json as plain JSON, so keys Tonicode does not know survive.
    const marketplaceFile = path.join(checkoutDir, MARKETPLACE_FILE_NAME);
    const existing = yield* fs.readFileString(marketplaceFile).pipe(
      Effect.flatMap(decodeJsonObject),
      Effect.orElseSucceed((): Record<string, unknown> => ({
        name: "tonicode-plugins",
        owner: { name: "" },
        plugins: [],
      })),
    );
    const listed = Array.isArray(existing.plugins) ? (existing.plugins as Array<unknown>) : [];
    const entry = {
      name: pluginId,
      source: `./plugins/${pluginId}`,
      description: manifest.description,
    };
    const others = listed.filter(
      (plugin) =>
        !(
          typeof plugin === "object" &&
          plugin !== null &&
          "name" in plugin &&
          plugin.name === pluginId
        ),
    );
    yield* encodeJsonPretty({ ...existing, plugins: [...others, entry] }).pipe(
      Effect.flatMap((json) => fs.writeFileString(marketplaceFile, `${json}\n`)),
      Effect.mapError(fail(pluginId, "write-failed")),
    );
    yield* git(["add", "-A"], url);
    // A machine without a git identity still publishes; the merge request shows who pushed.
    const identity = yield* git(["config", "user.email"], url).pipe(
      Effect.as([] as ReadonlyArray<string>),
      Effect.orElseSucceed(() => [
        "-c",
        "user.name=Tonicode",
        "-c",
        "user.email=tonicode@localhost",
      ]),
    );
    const title = `Publish ${manifest.name} ${manifest.version}`;
    yield* git([...identity, "commit", "-m", title], url);
    yield* git(["push", "--force-with-lease", "origin", `${branch}:${branch}`], url).pipe(
      Effect.mapError((error) =>
        fail(pluginId, "marketplace-unreachable")(`${redactUrl(url)}: ${error.detail ?? ""}`),
      ),
    );
    const opened = yield* Effect.scoped(
      Effect.gen(function* () {
        const bodyFile = yield* fs.makeTempFileScoped({ prefix: "plugin-publish-" });
        yield* fs.writeFileString(
          bodyFile,
          `${manifest.description}\n\nPublished from Tonicode. Merging publishes ${manifest.name} ${manifest.version} to everyone on this marketplace.`,
        );
        const provider = yield* sourceControl.resolve({ cwd: checkoutDir });
        yield* provider.createChangeRequest({
          cwd: checkoutDir,
          baseRefName: MARKETPLACE_BRANCH,
          headSelector: branch,
          title,
          bodyFile,
        });
      }),
    ).pipe(Effect.result);
    const createUrl = createMergeRequestUrl(redactUrl(url), branch);
    return {
      branch,
      version: manifest.version,
      mergeRequestOpened: opened._tag === "Success",
      ...(opened._tag === "Failure"
        ? {
            mergeRequestError: String(
              (opened.failure as { readonly message?: unknown }).message ?? opened.failure,
            ).replaceAll(url, redactUrl(url)),
            ...(createUrl === undefined ? {} : { createMergeRequestUrl: createUrl }),
          }
        : {}),
    } satisfies PluginPublishResult;
  });

  const marketplace = Effect.fn("PluginDistribution.marketplace")(function* (
    action: PluginMarketplaceAction,
  ) {
    switch (action.action) {
      case "status":
        return { status: yield* status() };
      case "check":
        yield* requireUrl;
        yield* check();
        return { status: yield* status() };
      case "set": {
        const url = action.url?.trim() || null;
        yield* settings
          .updateSettings({ plugins: { installed: {}, marketplace: url } })
          .pipe(Effect.mapError(fail("marketplace", "write-failed")));
        lastError = undefined;
        if (url !== null) yield* check().pipe(Effect.ignore);
        PubSub.publishUnsafe(statusChanged, undefined);
        return { status: yield* status() };
      }
      case "install": {
        const url = yield* requireUrl;
        const result = yield* gitLock.withPermits(1)(
          refresh(url).pipe(
            Effect.flatMap((entries) =>
              Effect.gen(function* () {
                const overwrite =
                  action.overwrite === true || (yield* isFromMarketplace(action.pluginId));
                return yield* installFromMain(entries, action.pluginId, overwrite);
              }),
            ),
          ),
        );
        PubSub.publishUnsafe(statusChanged, undefined);
        return { status: yield* status(), installed: [result] };
      }
      case "update": {
        const url = yield* requireUrl;
        const results = yield* gitLock.withPermits(1)(
          Effect.gen(function* () {
            const entries = yield* refresh(url);
            const { updates, installed } = yield* status();
            if (action.pluginId !== undefined && !installed.includes(action.pluginId)) {
              return yield* fail(
                action.pluginId,
                "not-found",
              )("not installed from the marketplace");
            }
            const targets =
              action.pluginId === undefined
                ? Object.keys(updates)
                : Object.hasOwn(updates, action.pluginId)
                  ? [action.pluginId]
                  : [];
            return yield* Effect.forEach(targets, (id) => installFromMain(entries, id, true));
          }),
        );
        PubSub.publishUnsafe(statusChanged, undefined);
        return { status: yield* status(), installed: results };
      }
      case "publish": {
        const url = yield* requireUrl;
        const published = yield* gitLock.withPermits(1)(publish(url, action.pluginId));
        // Leaves the checkout on main for the next check.
        yield* check().pipe(Effect.ignore);
        return { status: yield* status(), published };
      }
    }
  });

  const marketplaceChanges = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(statusChanged);
      return Stream.concat(Stream.make(undefined), Stream.fromSubscription(subscription)).pipe(
        Stream.mapEffect(() => status()),
      );
    }),
  ).pipe(Stream.scoped);

  // Updates are found at start and every few hours, and only shown: the user runs them.
  yield* check().pipe(
    Effect.ignore,
    Effect.repeat(Schedule.spaced(options.checkEvery ?? Duration.hours(3))),
    Effect.forkScoped,
  );

  return PluginDistribution.of({
    exportZip,
    importZip,
    installFolder,
    addConnector,
    marketplace,
    marketplaceChanges,
  });
});

export const layer = Layer.effect(PluginDistribution, make()).pipe(Layer.provide(Connectors.layer));
