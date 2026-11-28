// @effect-diagnostics nodeBuiltinImport:off - plugin server code runs in its own worker thread.
import * as NodeURL from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";

import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Esbuild from "esbuild";

import {
  PLUGIN_MANIFEST_FILE_NAME,
  PluginError,
  PluginManifestFromJson,
  type PluginCallInput,
  type PluginInfo,
  type PluginManifest,
} from "@t3tools/contracts";
import * as ServerConfig from "../config.ts";

export class PluginHost extends Context.Service<
  PluginHost,
  {
    /** Kept plugins in `pluginsDir`, each with its manifest or the text of why it cannot load. */
    readonly list: () => Effect.Effect<ReadonlyArray<PluginInfo>>;
    /**
     * Builds a view into one ES module. The view default-exports a React component that receives
     * `call(method, input)`; react and the jsx runtime come from `globalThis.__tonicodePluginRuntime`.
     */
    readonly buildView: (pluginId: string, viewId: string) => Effect.Effect<string, PluginError>;
    /** Calls a method the plugin's server entry returned, in that plugin's worker thread. */
    readonly call: (input: PluginCallInput) => Effect.Effect<unknown, PluginError>;
  }
>()("t3/plugins/PluginHost") {}

const decodeManifest = Schema.decodeEffect(PluginManifestFromJson);

const DETAIL_MAX_LENGTH = 2_000;
const detailOf = (cause: unknown) => {
  const text = cause instanceof Error ? cause.message : String(cause);
  return text.length > DETAIL_MAX_LENGTH ? `${text.slice(0, DETAIL_MAX_LENGTH)}…` : text;
};

// Modules a view shares with the host instead of bundling its own copy.
const SHARED_RUNTIME_MODULES = /^(?:react|react\/jsx-runtime|react-dom)$/;
const SHARED_RUNTIME_NAMESPACE = "tonicode-runtime";
const sharedRuntimeModules: Esbuild.Plugin = {
  name: "tonicode-shared-runtime",
  setup(build) {
    build.onResolve({ filter: SHARED_RUNTIME_MODULES }, (args) => ({
      path: args.path,
      namespace: SHARED_RUNTIME_NAMESPACE,
    }));
    build.onLoad({ filter: /.*/, namespace: SHARED_RUNTIME_NAMESPACE }, (args) => ({
      contents: `module.exports = globalThis.__tonicodePluginRuntime[${JSON.stringify(args.path)}];`,
      loader: "js",
    }));
  },
};

// Inline source runs from bundles, asar archives and single-executable builds without module files.
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const message = (error) => String((error && error.message) || error);
const ready = import(workerData.file).then((module) => {
  if (typeof module.default !== "function") {
    throw new Error("The server entry must default-export a function.");
  }
  return module.default(workerData.api);
});
ready.catch((error) => parentPort.postMessage({ type: "failed", error: message(error) }));
parentPort.on("message", async (request) => {
  try {
    const methods = await ready;
    if (!methods || !Object.hasOwn(methods, request.method) || typeof methods[request.method] !== "function") {
      throw new Error("The server entry has no method " + JSON.stringify(request.method) + ".");
    }
    const value = await methods[request.method](request.input);
    parentPort.postMessage({ type: "reply", id: request.id, ok: true, value });
  } catch (error) {
    parentPort.postMessage({ type: "reply", id: request.id, ok: false, error: message(error) });
  }
});
`;

type WorkerMessage =
  | { readonly type: "reply"; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly type: "reply"; readonly id: number; readonly ok: false; readonly error: string }
  | { readonly type: "failed"; readonly error: string };

interface PluginWorker {
  readonly thread: NodeWorkerThreads.Worker;
  readonly pending: Map<number, (reply: Effect.Effect<unknown, PluginError>) => void>;
  nextId: number;
}

export const make = Effect.fn("PluginHost.make")(function* (
  options: { readonly callTimeout?: Duration.Input } = {},
) {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const callTimeout = options.callTimeout ?? Duration.seconds(10);

  const workers = new Map<string, PluginWorker>();
  // Why a plugin's server code was stopped; cleared by its next successful call.
  const failures = new Map<string, string>();

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const worker of workers.values()) void worker.thread.terminate();
      workers.clear();
    }),
  );

  const loadManifest = Effect.fn("PluginHost.loadManifest")(function* (pluginId: string) {
    // Ids arrive from clients; one plain folder name, never a path or a draft.
    if (pluginId === "" || pluginId.startsWith(".") || /[\\/]/.test(pluginId)) {
      return yield* new PluginError({ pluginId, reason: "not-found" });
    }
    const pluginDir = path.join(config.pluginsDir, pluginId);
    const raw = yield* fs.readFileString(path.join(pluginDir, PLUGIN_MANIFEST_FILE_NAME)).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          fs.exists(pluginDir).pipe(
            Effect.orElseSucceed(() => false),
            Effect.flatMap((exists) =>
              Effect.fail(
                exists
                  ? new PluginError({
                      pluginId,
                      reason: "invalid-manifest",
                      detail:
                        error.reason._tag === "NotFound"
                          ? `${PLUGIN_MANIFEST_FILE_NAME} is missing`
                          : detailOf(error),
                    })
                  : new PluginError({ pluginId, reason: "not-found" }),
              ),
            ),
          ),
      }),
    );
    const manifest = yield* decodeManifest(raw).pipe(
      Effect.catchTags({
        SchemaError: (error) =>
          Effect.fail(
            new PluginError({ pluginId, reason: "invalid-manifest", detail: detailOf(error) }),
          ),
      }),
    );
    if (manifest.id !== pluginId) {
      return yield* new PluginError({
        pluginId,
        reason: "invalid-manifest",
        detail: `id: "${manifest.id}" must equal the folder name "${pluginId}"`,
      });
    }
    return manifest;
  });

  /** Bundles one entry into the plugin's cache folder and returns the output. */
  const bundle = Effect.fn("PluginHost.bundle")(function* (
    pluginId: string,
    target: {
      readonly field: string;
      readonly entry: string;
      readonly outName: string;
      readonly platform: "browser" | "node";
    },
  ) {
    const pluginDir = path.join(config.pluginsDir, pluginId);
    const entryPath = path.resolve(pluginDir, target.entry);
    const relative = path.relative(pluginDir, entryPath);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
      return yield* new PluginError({
        pluginId,
        reason: "invalid-manifest",
        detail: `${target.field}: must be a file inside the plugin folder`,
      });
    }
    const outfile = path.join(config.pluginCacheDir, pluginId, target.outName);
    // shortcut: rebuilds on every request; key the cache by plugin hash + app version (#26) when builds get slow.
    // shortcut: views get no Tailwind build of their own, so only classes the app already uses
    // apply; compile with @tailwindcss/node against apps/web/src/index.css per #26 when plugins need more.
    const result = yield* Effect.tryPromise({
      try: () =>
        Esbuild.build({
          absWorkingDir: pluginDir,
          entryPoints: [entryPath],
          outfile,
          bundle: true,
          format: "esm",
          platform: target.platform,
          target: target.platform === "node" ? "node22" : "es2022",
          jsx: "automatic",
          write: false,
          logLevel: "silent",
          ...(target.platform === "node"
            ? {
                // Bundled CommonJS packages may still require Node built-ins.
                banner: {
                  js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
                },
              }
            : {
                define: { "process.env.NODE_ENV": '"production"' },
                plugins: [sharedRuntimeModules],
              }),
        }),
      catch: (cause) =>
        new PluginError({
          pluginId,
          reason: "build-failed",
          // Machine paths are noise to the user and the agent; name files as the plugin does.
          detail: detailOf(cause).replaceAll(pluginDir + path.sep, ""),
        }),
    });
    const output = result.outputFiles.find((file) => file.path === outfile);
    if (!output) {
      return yield* new PluginError({ pluginId, reason: "build-failed", detail: "No output" });
    }
    yield* fs.makeDirectory(path.dirname(outfile), { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(outfile, output.text)),
      Effect.mapError(
        (cause) => new PluginError({ pluginId, reason: "build-failed", detail: detailOf(cause) }),
      ),
    );
    return { file: outfile, text: output.text };
  });

  const stopWorker = (pluginId: string, worker: PluginWorker, reason: string) => {
    if (workers.get(pluginId) === worker) workers.delete(pluginId);
    failures.set(pluginId, reason);
    void worker.thread.terminate();
    const failure = Effect.fail(
      new PluginError({ pluginId, reason: "server-failed", detail: reason }),
    );
    for (const resume of worker.pending.values()) resume(failure);
    worker.pending.clear();
  };

  const startWorker = Effect.fn("PluginHost.startWorker")(function* (
    pluginId: string,
    serverEntry: string,
  ) {
    const { file } = yield* bundle(pluginId, {
      field: "server",
      entry: serverEntry,
      outName: "server.mjs",
      platform: "node",
    });
    // Another call may have started it while this one was building.
    const existing = workers.get(pluginId);
    if (existing) return existing;
    const thread = new NodeWorkerThreads.Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { file: NodeURL.pathToFileURL(file).href, api: { pluginId } },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    thread.unref();
    const worker: PluginWorker = { thread, pending: new Map(), nextId: 0 };
    workers.set(pluginId, worker);
    thread.on("message", (message: WorkerMessage) => {
      if (message.type === "failed") {
        stopWorker(pluginId, worker, `Server entry failed to start: ${message.error}`);
        return;
      }
      const resume = worker.pending.get(message.id);
      worker.pending.delete(message.id);
      resume?.(
        message.ok
          ? Effect.succeed(message.value)
          : Effect.fail(
              new PluginError({
                pluginId,
                reason: "server-failed",
                detail: detailOf(message.error),
              }),
            ),
      );
    });
    thread.on("error", (error) => stopWorker(pluginId, worker, detailOf(error)));
    thread.on("exit", (code) => {
      if (workers.get(pluginId) === worker) {
        stopWorker(pluginId, worker, `Server code exited with code ${code}`);
      }
    });
    return worker;
  });

  const list = Effect.fn("PluginHost.list")(function* () {
    const names = yield* fs
      .readDirectory(config.pluginsDir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const folders = yield* Effect.filter(
      names.filter((name) => !name.startsWith(".")).toSorted(),
      (name) =>
        fs.stat(path.join(config.pluginsDir, name)).pipe(
          Effect.map((info) => info.type === "Directory"),
          Effect.orElseSucceed(() => false),
        ),
      { concurrency: "unbounded" },
    );
    return yield* Effect.forEach(
      folders,
      (id) =>
        loadManifest(id).pipe(
          Effect.match({
            onFailure: (error): PluginInfo => ({ id, error: error.message }),
            onSuccess: (manifest: PluginManifest): PluginInfo => {
              const failure = failures.get(id);
              return failure === undefined ? { id, manifest } : { id, manifest, error: failure };
            },
          }),
        ),
      { concurrency: "unbounded" },
    );
  });

  const buildView = Effect.fn("PluginHost.buildView")(function* (pluginId: string, viewId: string) {
    const manifest = yield* loadManifest(pluginId);
    const index = manifest.views?.findIndex((view) => view.id === viewId) ?? -1;
    const view = manifest.views?.[index];
    if (!view) {
      return yield* new PluginError({ pluginId, reason: "not-found", detail: `view ${viewId}` });
    }
    const { text } = yield* bundle(pluginId, {
      field: `views[${index}].entry`,
      entry: view.entry,
      outName: `view-${view.id}.js`,
      platform: "browser",
    });
    return text;
  });

  const call = Effect.fn("PluginHost.call")(function* (input: PluginCallInput) {
    const { pluginId } = input;
    const manifest = yield* loadManifest(pluginId);
    if (manifest.server === undefined) {
      return yield* new PluginError({ pluginId, reason: "no-server" });
    }
    const worker = workers.get(pluginId) ?? (yield* startWorker(pluginId, manifest.server));
    const id = worker.nextId++;
    const value = yield* Effect.callback<unknown, PluginError>((resume) => {
      worker.pending.set(id, resume);
      worker.thread.postMessage({ id, method: input.method, input: input.input });
      return Effect.sync(() => worker.pending.delete(id));
    }).pipe(
      Effect.timeoutOrElse({
        duration: callTimeout,
        orElse: () => {
          stopWorker(pluginId, worker, `A call to ${input.method} did not answer in time`);
          return Effect.fail(new PluginError({ pluginId, reason: "timeout" }));
        },
      }),
    );
    failures.delete(pluginId);
    return value;
  });

  return PluginHost.of({ list, buildView, call });
});

export const layer = Layer.effect(PluginHost, make());
