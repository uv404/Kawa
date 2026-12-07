// @effect-diagnostics nodeBuiltinImport:off - worker threads for plugin code, and a raw recursive watch that keeps null-filename events.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";

import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { Plugin as EsbuildPlugin } from "esbuild";

import {
  draftPluginKey,
  isPluginEnabledForProject,
  parseDraftPluginKey,
  PLUGIN_MANIFEST_FILE_NAME,
  PluginError,
  PluginManifestFromJson,
  type PluginBrand,
  type PluginBrandInfo,
  pluginBrandFilePath,
  pluginBrandFileUrl,
  pluginBrandFiles,
  pluginBrandThemeId,
  type ConnectorError,
  type ConnectorSetInput,
  type PluginCallInput,
  type PluginChannelInput,
  type PluginDiskUse,
  type PluginInfo,
  type PluginManifest,
  type PluginSetEnabledInput,
  type PluginKeepDraftInput,
  type PluginInstallSkillInput,
  type PluginSetSettingInput,
  type PluginSetProjectEnabledInput,
  type PluginSetViewPlacementsInput,
  type ProjectId,
  ThreadId,
  type PluginViewPlacement,
} from "@t3tools/contracts";
import { PLUGIN_SHOW_MAX_INPUT_BYTES } from "@t3tools/shared/toolOutput";
import * as ServerConfig from "../config.ts";
import { MAX_THEME_FILE_BYTES } from "../environmentTheme.ts";
import * as ServerSettings from "../serverSettings.ts";
import { resolveClaudeUserConfigDir } from "../provider/ClaudeSkillSettings.ts";
import * as PluginCheck from "./pluginCheck.ts";
import { seedBundledPlugin } from "./bundledPlugins.ts";
import * as Connectors from "./Connectors.ts";
import * as PluginStorage from "./PluginStorage.ts";
import * as PluginToolInput from "./pluginToolInput.ts";

// esbuild needs its adjacent platform binary when loaded from a single-executable.
const Esbuild = NodeModule.createRequire(import.meta.url)("esbuild") as typeof import("esbuild");

/** Answers one `api.<namespace>.<op>(args)` call; `manifest` and `pluginId` (a draft's key) are the caller's. */
export type PluginApiHandler = (
  op: string,
  args: unknown,
  manifest: PluginManifest,
  pluginId: string,
) => Effect.Effect<unknown, string>;

export class PluginHost extends Context.Service<
  PluginHost,
  {
    /**
     * Kept plugins in `pluginsDir`, each with its manifest or the text of why it cannot load.
     * Rescans first, so it is current even if the watcher missed a change.
     */
    readonly list: () => Effect.Effect<ReadonlyArray<PluginInfo>>;
    /** Bytes each plugin folder takes, `node_modules` included; measured only when asked. */
    readonly diskUse: () => Effect.Effect<PluginDiskUse>;
    /** The list now and again whenever a plugin is added, edited, removed, fails or recovers. */
    readonly changes: Stream.Stream<ReadonlyArray<PluginInfo>>;
    /**
     * Builds a view into one ES module. The view default-exports a React component that receives
     * `call(method, input)`; react and the jsx runtime come from `globalThis.__tonicodePluginRuntime`.
     */
    readonly buildView: (
      pluginId: string,
      viewId: string,
      projectId?: ProjectId,
      placement?: PluginViewPlacement,
    ) => Effect.Effect<string, PluginError>;
    /** Calls a method the plugin's server entry returned, in that plugin's worker thread. */
    readonly call: (input: PluginCallInput) => Effect.Effect<unknown, PluginError>;
    /**
     * Safe mode: every plugin is off until it is turned off or the server restarts. Starts on with
     * `T3CODE_SAFE_MODE=1` (the desktop's `--safe-mode`), so a plugin that breaks Tonicode can be fixed.
     */
    readonly setSafeMode: (enabled: boolean) => Effect.Effect<void>;
    /** Each setting in plugin.json `settings` with its saved value, or its default. */
    readonly settings: (pluginId: string) => Effect.Effect<Record<string, unknown>, PluginError>;
    /** Saves one declared setting after checking the value against its type. */
    readonly setSetting: (input: PluginSetSettingInput) => Effect.Effect<void, PluginError>;
    /** Copies a skill from the plugin's `skills` into the server's Claude home; never removes one. */
    readonly installSkill: (input: PluginInstallSkillInput) => Effect.Effect<void, PluginError>;
    /** Turns a plugin off (stops its worker, builds nothing) or back on; saved in server settings. */
    readonly setEnabled: (input: PluginSetEnabledInput) => Effect.Effect<void, PluginError>;
    readonly setProjectEnabled: (
      input: PluginSetProjectEnabledInput,
    ) => Effect.Effect<void, PluginError>;
    /** Chooses which of its allowed placements a view shows in; saved in server settings. */
    readonly setViewPlacements: (
      input: PluginSetViewPlacementsInput,
    ) => Effect.Effect<void, PluginError>;
    /** Deletes a kept plugin's folder, build cache and settings record. */
    readonly remove: (pluginId: string) => Effect.Effect<void, PluginError>;
    /**
     * What the plugin's server code publishes with `api.publish(channel, value)`: the last value,
     * then each new one, at most a few per second. Subscribing starts the server code.
     */
    readonly channel: (input: PluginChannelInput) => Stream.Stream<unknown, PluginError>;
    /**
     * Checks a plugin without running its code: plugin.json, every build, dependencies and paths.
     * Each finding names the field or file it is about.
     */
    readonly check: (pluginId: string) => Effect.Effect<
      {
        readonly folder: string;
        readonly findings: ReadonlyArray<PluginCheck.PluginCheckFinding>;
      },
      PluginError
    >;
    /**
     * Runs a tool from plugin.json `agentTools` after checking its input against the declared
     * schema. Time limit or interruption (a stopped turn) ends the worker and what it spawned.
     */
    readonly callAgentTool: (
      input: {
        readonly pluginId: string;
        readonly tool: string;
        readonly input: unknown;
        readonly projectId?: ProjectId;
        /** The calling thread; server code gets it as `threadId` in the method's context. */
        readonly threadId?: string;
      },
      onProgress?: (message: string) => void,
    ) => Effect.Effect<unknown, PluginError>;
    /**
     * The caller thread's draft folder for `pluginId`, created if needed: a copy of the kept plugin
     * with that id when there is one, else empty. The returned key addresses the draft everywhere.
     */
    readonly createDraft: (
      threadId: string,
      pluginId: string,
    ) => Effect.Effect<{ readonly pluginId: string; readonly folder: string }, PluginError>;
    /** Moves a draft to `plugins/<id>`; replacing a kept plugin needs `overwrite`. */
    readonly keepDraft: (
      input: PluginKeepDraftInput,
    ) => Effect.Effect<{ readonly pluginId: string }, PluginError>;
    /**
     * Moves a prepared folder to `plugins/<id>`; replacing a kept plugin needs `overwrite`, and its
     * storage and settings record stay. `installError` (npm's output) shows as the plugin's error
     * until it is installed again or reloaded.
     */
    readonly install: (input: {
      readonly folder: string;
      readonly pluginId: string;
      readonly overwrite: boolean;
      readonly installError?: string;
    }) => Effect.Effect<void, PluginError>;
    /** Deletes a draft with its build cache and scratch storage. */
    readonly discardDraft: (key: string) => Effect.Effect<void, PluginError>;
    /** Deletes drafts with no file changed in a week; returns how many. */
    readonly removeOldDrafts: () => Effect.Effect<number>;
    /** Deletes every draft a thread owns; called when the thread is deleted, not archived. */
    readonly removeThreadDrafts: (threadId: string) => Effect.Effect<void, PluginError>;
    /** Rebuilds the plugin and stops its worker thread, so the next call runs fresh code. */
    readonly reload: (pluginId: string) => Effect.Effect<PluginInfo, PluginError>;
    /**
     * Answers `api.<namespace>.<op>(args)` from plugin server code with `handler(op, args)`, for
     * services the host cannot depend on directly. The error is text shown to the plugin.
     */
    readonly provideApi: (namespace: string, handler: PluginApiHandler) => Effect.Effect<void>;
    /**
     * Sends an event to server code that subscribed with `api.on(name, handler)`, starting code that
     * declares it in `events` when it is not running. Completes once posted; never waits for a
     * handler, so plugins cannot delay or change Tonicode.
     */
    readonly emit: (name: string, payload: unknown) => Effect.Effect<void>;
    /** Copies a plugin shipped with the build into the plugins folder again, after a delete. */
    readonly restoreBundled: (pluginId: string) => Effect.Effect<void, PluginError>;
    /** The absolute path of a file a kept plugin's `brand` names, for the brand file route. */
    readonly brandFile: (
      pluginId: string,
      file: string,
      preview?: boolean,
    ) => Effect.Effect<string | undefined>;
    readonly previewBrand: (pluginId: string) => Effect.Effect<PluginBrandInfo | undefined>;
    /** Saves or (with `null`) deletes a connector's credential; plugins see the new status. */
    readonly setConnectorCredential: (
      input: ConnectorSetInput,
    ) => Effect.Effect<void, ConnectorError>;
  }
>()("t3/plugins/PluginHost") {}

const decodeManifest = Schema.decodeEffect(PluginManifestFromJson);

/** Server methods plugin.json says exist; the worker fails to start when one is missing. */
const requiredMethods = (manifest: PluginManifest | undefined) => [
  ...(manifest?.commandPaletteActions ?? []).map((action) => action.id),
  ...(manifest?.agentTools ?? []).map((tool) => tool.name),
];

/** Ids arrive from clients; one plain folder name, never a path, a drive or a draft. */
const isPluginFolderName = (pluginId: string) =>
  pluginId !== "" && !pluginId.startsWith(".") && !/[\\/:@]/.test(pluginId);

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const DRAFTS_FOLDER = ".drafts";
const OLD_DRAFT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// A draft's thread folder (its id with `:` as `~`); paths and Windows-reserved characters get none.
const DRAFT_THREAD_FOLDER = /^[A-Za-z0-9_~-]+$/;
const threadFolder = (threadId: string) => draftPluginKey("", threadId).slice(1);

/** Where a plugin key lives under the plugins folder, or undefined when it is not a key at all. */
const pluginFolderOfKey = (key: string): ReadonlyArray<string> | undefined => {
  const draft = parseDraftPluginKey(key);
  if (draft === undefined) return isPluginFolderName(key) ? [key] : undefined;
  const folder = key.slice(key.indexOf("@") + 1);
  // Round-trips only when the thread id had no `~` of its own.
  return isPluginFolderName(draft.pluginId) &&
    DRAFT_THREAD_FOLDER.test(folder) &&
    draftPluginKey(draft.pluginId, draft.threadId) === key
    ? [DRAFTS_FOLDER, folder, draft.pluginId]
    : undefined;
};

const CONNECTOR_SKILL_PREFIX = "connector-";
// In the plugin's own storage, so settings live and go with its other data.
const SETTINGS_STORAGE_KEY = "tonicode:settings";

const DETAIL_MAX_LENGTH = 2_000;
const detailOf = (cause: unknown) => {
  const text = cause instanceof Error ? cause.message : String(cause);
  return text.length > DETAIL_MAX_LENGTH ? `${text.slice(0, DETAIL_MAX_LENGTH)}…` : text;
};

// Modules a view shares with the host instead of bundling its own copy.
// `tonicode` holds the view hooks (`useChannel`, `useRefresh`); `tonicode/ui` the app's components
// and chart wrapper. The client loads the heavy ones only when a view imports them.
const SHARED_RUNTIME_MODULES =
  /^(?:react|react\/jsx-runtime|react-dom|tonicode|tonicode\/ui|lucide-react|recharts|@dnd-kit\/(?:core|sortable|utilities|modifiers))$/;
const SHARED_RUNTIME_NAMESPACE = "tonicode-runtime";
const sharedRuntimeModules: EsbuildPlugin = {
  name: "tonicode-shared-runtime",
  setup(build) {
    build.onResolve({ filter: SHARED_RUNTIME_MODULES }, (args) => ({
      path: args.path,
      namespace: SHARED_RUNTIME_NAMESPACE,
    }));
    build.onResolve({ filter: /^[^./\\]/ }, async (args) => {
      if (
        args.kind === "entry-point" ||
        args.kind === "url-token" ||
        args.pluginData?.tonicodeResolve
      )
        return;
      const resolved = await build.resolve(args.path, {
        kind: args.kind,
        importer: args.importer,
        resolveDir: args.resolveDir,
        pluginData: { tonicodeResolve: true },
      });
      const pluginModules = `${build.initialOptions.absWorkingDir!.replaceAll("\\", "/")}/node_modules/`;
      if (
        resolved.errors.length === 0 &&
        resolved.path.replaceAll("\\", "/").startsWith(pluginModules)
      ) {
        return { ...resolved, pluginData: undefined };
      }
      return {
        errors: [
          {
            text: `Plugin view import "${args.path}" is not shared. Use tonicode/ui for controls and tables, recharts for charts, or @dnd-kit/core and @dnd-kit/sortable for drag and drop. Keep navigation in view state. Other browser dependencies must be installed in this plugin's own package.json and node_modules.`,
          },
        ],
      };
    });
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
// Plugin API calls run on the main side, where credentials and storage live.
const apiPending = new Map();
const eventHandlers = new Map();
let nextApiId = 0;
const request = (op, args) =>
  new Promise((resolve, reject) => {
    const id = nextApiId++;
    apiPending.set(id, { resolve, reject });
    parentPort.postMessage({ type: "api", id, op, args });
  });
const storageCalls = new Map();
let nextStorageCall = 0;
const storageCall = (operation, args) =>
  new Promise((resolve, reject) => {
    const id = nextStorageCall++;
    storageCalls.set(id, { resolve, reject });
    parentPort.postMessage({ type: "storage", id, operation, args });
  });
const storageScope = (scope) => ({
  get: (key) => storageCall("get", [scope, key]),
  set: (key, value) => storageCall("set", [scope, key, value]),
  delete: (key) => storageCall("delete", [scope, key]),
  keys: () => storageCall("keys", [scope]),
  readFile: (name) => storageCall("readFile", [scope, name]),
  writeFile: (name, data) => storageCall("writeFile", [scope, name, data]),
  deleteFile: (name) => storageCall("deleteFile", [scope, name]),
  listFiles: () => storageCall("listFiles", [scope]),
  fileUrl: (name) =>
    "/api/plugins/" + workerData.api.pluginId + "/storage/" + encodeURIComponent(scope) + "/" + encodeURIComponent(name),
});
const scopeOf = (kind) => (id) => {
  if (typeof id !== "string" || id === "") throw new TypeError("storage." + kind + "(id) needs a non-empty string id");
  return storageScope(kind + ":" + id);
};
// Processes started here are reported so the host kills them when it ends this worker.
const spawn = (...args) => {
  const child = require("node:child_process").spawn(...args);
  if (child.pid !== undefined) {
    const pid = child.pid;
    parentPort.postMessage({ type: "spawned", pid });
    child.once("exit", () => parentPort.postMessage({ type: "spawn-exited", pid }));
  }
  return child;
};
const projectOption = (options) =>
  options.projectId === undefined ? {} : { projectId: String(options.projectId) };
const api = {
  ...workerData.api,
  spawn,
  storage: { plugin: storageScope("plugin"), project: scopeOf("project"), thread: scopeOf("thread") },
  publish: (channel, value) => parentPort.postMessage({ type: "publish", channel: String(channel), value }),
  settings: () => request("settings.get", {}),
  tonicode: {
    projects: () => request("tonicode.projects", {}),
    threads: (input = {}) => request("tonicode.threads", input),
    issues: (input = {}) => request("tonicode.issues", input),
    pullRequests: (input = {}) => request("tonicode.pullRequests", input),
  },
  ui: { requestInput: (input) => request("ui.requestInput", input) },
  workflows: {
    start: (input) => request("workflows.start", input),
    signal: (input) => request("workflows.signal", input),
  },
  on: (name, handler) => {
    if (typeof handler !== "function") throw new TypeError("api.on(name, handler) needs a function");
    const key = String(name);
    if (!eventHandlers.has(key)) {
      eventHandlers.set(key, []);
      parentPort.postMessage({ type: "subscribe", name: key });
    }
    eventHandlers.get(key).push(handler);
  },
  mcp: {
    tools: (server, options = {}) => request("mcp.tools", { server: String(server), ...projectOption(options) }),
    call: (server, tool, args, options = {}) =>
      request("mcp.call", { server: String(server), tool: String(tool), args, ...projectOption(options) }),
  },
  connectors: {
    fetch: async (connectorId, path, init = {}) => {
      const response = await request("connectors.fetch", {
        connectorId: String(connectorId),
        path: String(path),
        ...(init.method === undefined ? {} : { method: String(init.method) }),
        ...(init.headers === undefined ? {} : { headers: init.headers }),
        ...(init.body === undefined ? {} : { body: String(init.body) }),
      });
      return {
        ...response,
        ok: response.status >= 200 && response.status < 300,
        text: () => response.body,
        json: () => JSON.parse(response.body),
      };
    },
  },
};
const ready = import(workerData.file).then((module) => {
  if (typeof module.default !== "function") {
    throw new Error("The server entry must default-export a function.");
  }
  return module.default(api);
});
const methodsReady = ready.then((methods) => {
  for (const id of workerData.actionIds) {
    if (!methods || !Object.hasOwn(methods, id) || typeof methods[id] !== "function") {
      throw new Error(JSON.stringify(id) + " is declared in plugin.json but the server entry has no such method.");
    }
  }
  return methods;
});
methodsReady.then(
  () => parentPort.postMessage({ type: "ready" }),
  (error) => parentPort.postMessage({ type: "failed", error: message(error) }),
);
parentPort.on("message", async (request) => {
  if (request.type === "event") {
    // Notification only: what a handler returns or throws never reaches Tonicode.
    for (const handler of eventHandlers.get(request.name) ?? []) {
      Promise.resolve()
        .then(() => handler(request.payload))
        .catch((error) => console.error("plugin event handler failed:", message(error)));
    }
    return;
  }
  if (request.type === "api-reply") {
    const pending = apiPending.get(request.id);
    apiPending.delete(request.id);
    if (pending) request.ok ? pending.resolve(request.value) : pending.reject(new Error(request.error));
    return;
  }
  if (request.type === "storage-reply") {
    const call = storageCalls.get(request.id);
    storageCalls.delete(request.id);
    if (request.ok) call?.resolve(request.value);
    else call?.reject(new Error(request.error));
    return;
  }
  try {
    const methods = await methodsReady;
    if (!methods || !Object.hasOwn(methods, request.method) || typeof methods[request.method] !== "function") {
      throw new Error("The server entry has no method " + JSON.stringify(request.method) + ".");
    }
    const progress = (text) =>
      parentPort.postMessage({ type: "progress", id: request.id, message: String(text) });
    const context = request.threadId === undefined ? { progress } : { progress, threadId: request.threadId };
    const value = await methods[request.method](request.input, context);
    parentPort.postMessage({ type: "reply", id: request.id, ok: true, value });
  } catch (error) {
    parentPort.postMessage({ type: "reply", id: request.id, ok: false, error: message(error) });
  }
});
`;

type WorkerMessage =
  | { readonly type: "ready" }
  | { readonly type: "reply"; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly type: "reply"; readonly id: number; readonly ok: false; readonly error: string }
  | { readonly type: "failed"; readonly error: string }
  | { readonly type: "publish"; readonly channel: string; readonly value: unknown }
  | {
      readonly type: "storage";
      readonly id: number;
      readonly operation: unknown;
      readonly args: unknown;
    }
  | { readonly type: "publish"; readonly channel: string; readonly value: unknown }
  | { readonly type: "progress"; readonly id: number; readonly message: string }
  | { readonly type: "spawned"; readonly pid: number }
  | { readonly type: "spawn-exited"; readonly pid: number }
  | { readonly type: "api"; readonly id: number; readonly op: string; readonly args: unknown }
  | { readonly type: "subscribe"; readonly name: string };

const ConnectorFetchArgs = Schema.Struct({
  connectorId: Schema.String,
  path: Schema.String,
  method: Schema.optionalKey(Schema.String),
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  body: Schema.optionalKey(Schema.String),
});
const decodeConnectorFetchArgs = Schema.decodeUnknownEffect(ConnectorFetchArgs);

// Batches rapid publishes: a viewer gets the latest value at most this often.
const CHANNEL_PUSH_INTERVAL = Duration.millis(250);

interface PluginChannel {
  readonly pluginId: string;
  /** Signals a new value in `latestValues`; viewers read the value when they send it. */
  readonly updates: PubSub.PubSub<void>;
  viewers: number;
}

/**
 * Which plugin a recursive watch event under `pluginsDir` touches: its id, `null` to rescan every
 * plugin (no filename, which can mean lost events), or `undefined` to ignore it.
 */
export const pluginIdOfWatchPath = (filename: string | null): string | null | undefined => {
  if (filename === null) return null;
  const segments = filename.split(/[\\/]/);
  if (segments[0] === DRAFTS_FOLDER) {
    // A draft folder appearing or going away: rescan to find it.
    if (segments.length < 4) return null;
    if (segments.includes("node_modules")) return undefined;
    const key = `${segments[2] ?? ""}@${segments[1] ?? ""}`;
    return pluginFolderOfKey(key) ? key : undefined;
  }
  const id = segments[0];
  // Dot folders hold drafts; node_modules churns on installs and is never plugin source.
  if (!id || id.startsWith(".") || segments.includes("node_modules")) return undefined;
  return id;
};

const WATCH_DEBOUNCE = Duration.millis(300);
const WATCH_RESTART = Schedule.exponential(Duration.seconds(1)).pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(30))),
  ),
);

interface PluginWorker {
  readonly thread: NodeWorkerThreads.Worker;
  readonly ready: Deferred.Deferred<void, PluginError>;
  readonly pending: Map<number, (reply: Effect.Effect<unknown, PluginError>) => void>;
  readonly progress: Map<number, (message: string) => void>;
  /** Processes the plugin started with `api.spawn`, killed when the worker ends. */
  readonly children: Set<number>;
  /** `api.ui.*` calls waiting on the user; interrupted when the worker ends. */
  readonly userWaits: Set<Fiber.Fiber<unknown, unknown>>;
  /** Event names the server code subscribed to with `api.on`. */
  readonly events: Set<string>;
  nextId: number;
}

export const make = Effect.fn("PluginHost.make")(function* (
  options: {
    readonly callTimeout?: Duration.Input;
    /** Agent tools run longer than view calls; past this, longer work belongs in a workflow. */
    readonly agentToolTimeLimit?: Duration.Input;
    readonly safeMode?: boolean;
    /** Plugins shipped with the build, copied into the plugins folder on first start. */
    readonly bundledPluginsDir?: string;
  } = {},
) {
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const connectors = yield* Connectors.Connectors;
  const callTimeout = options.callTimeout ?? Duration.seconds(10);
  const agentToolTimeLimit = Duration.fromInputUnsafe(
    options.agentToolTimeLimit ?? Duration.minutes(3),
  );
  const storage = yield* PluginStorage.PluginStorage;
  // Storage calls arrive in worker message callbacks and finish even if the worker is stopped.
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const apiProviders = new Map<string, PluginApiHandler>();
  let safeMode =
    options.safeMode ?? (yield* Config.Boolean("T3CODE_SAFE_MODE").pipe(Config.withDefault(false)));

  /** The folder of a plugin key; keys from clients are checked with `pluginFolderOfKey` first. */
  const dirOf = (key: string) => path.join(config.pluginsDir, ...(pluginFolderOfKey(key) ?? [key]));

  const workers = new Map<string, PluginWorker>();
  // Why a plugin's server code was stopped; cleared by its next successful call or a reload.
  const failures = new Map<string, string>();
  // Why installing a plugin's dependencies failed; shown over its build error, which it causes.
  const installErrors = new Map<string, string>();
  // The last load of each plugin folder, keyed by id; `revision` is its source fingerprint.
  const loaded = new Map<string, PluginInfo>();
  const changed = yield* PubSub.sliding<void>(1);
  // Keyed by `pluginId/channel`. Channels live as long as the host; last values until a reload.
  const channels = new Map<string, PluginChannel>();
  const latestValues = new Map<string, { readonly value: unknown }>();
  const isViewed = (pluginId: string) =>
    [...channels.values()].some((channel) => channel.pluginId === pluginId && channel.viewers > 0);
  const refreshLock = yield* Semaphore.make(1);
  const mutationLock = yield* Semaphore.make(1);

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const worker of workers.values()) void worker.thread.terminate();
      workers.clear();
    }),
  );

  const loadManifest = Effect.fn("PluginHost.loadManifest")(function* (pluginId: string) {
    if (pluginFolderOfKey(pluginId) === undefined) {
      return yield* new PluginError({ pluginId, reason: "not-found" });
    }
    const pluginDir = dirOf(pluginId);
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
    const folderName = parseDraftPluginKey(pluginId)?.pluginId ?? pluginId;
    if (manifest.id !== folderName) {
      return yield* new PluginError({
        pluginId,
        reason: "invalid-manifest",
        detail: `id: "${manifest.id}" must equal the folder name "${folderName}"`,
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
    const pluginDir = dirOf(pluginId);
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

  const endWorker = (pluginId: string, worker: PluginWorker, reason: string) => {
    if (workers.get(pluginId) === worker) workers.delete(pluginId);
    void worker.thread.terminate();
    for (const pid of worker.children) {
      try {
        process.kill(pid);
      } catch {
        // Already gone.
      }
    }
    worker.children.clear();
    for (const fiber of worker.userWaits) runFork(Fiber.interrupt(fiber));
    worker.userWaits.clear();
    worker.progress.clear();
    const error = new PluginError({ pluginId, reason: "server-failed", detail: reason });
    Deferred.doneUnsafe(worker.ready, Effect.fail(error));
    for (const resume of worker.pending.values()) resume(Effect.fail(error));
    worker.pending.clear();
  };

  const stopWorker = (pluginId: string, worker: PluginWorker, reason: string) => {
    if (workers.get(pluginId) !== worker) return;
    endWorker(pluginId, worker, reason);
    failures.set(pluginId, reason);
    PubSub.publishUnsafe(changed, undefined);
  };

  /** One plugin API call from server code; the error is text shown to the plugin. */
  const handleApi = Effect.fn("PluginHost.handleApi")(function* (
    pluginId: string,
    op: string,
    args: unknown,
  ) {
    const manifest = yield* loadManifest(pluginId).pipe(Effect.mapError((error) => error.message));
    const invalid = (error: Schema.SchemaError) => `${op}: ${detailOf(error)}`;
    switch (op) {
      case "settings.get":
        return yield* readSettings(pluginId, manifest).pipe(
          Effect.mapError((error) => error.message),
        );
      case "connectors.fetch": {
        const { connectorId, ...request } = yield* decodeConnectorFetchArgs(args).pipe(
          Effect.mapError(invalid),
        );
        if (!manifest.connectors?.includes(connectorId)) {
          return yield* Effect.fail(
            `${connectorId}: add it to "connectors" in ${PLUGIN_MANIFEST_FILE_NAME} first`,
          );
        }
        return yield* connectors.fetch(connectorId, request);
      }
      default: {
        const dot = op.indexOf(".");
        const provider = dot > 0 ? apiProviders.get(op.slice(0, dot)) : undefined;
        if (!provider) return yield* Effect.fail(`Unknown plugin API "${op}"`);
        return yield* provider(op.slice(dot + 1), args, manifest, pluginId);
      }
    }
  });
  const readSettings = Effect.fn("PluginHost.readSettings")(function* (
    pluginId: string,
    manifest: PluginManifest,
  ) {
    const saved = yield* storage.handle(pluginId, "get", ["plugin", SETTINGS_STORAGE_KEY]);
    const values =
      typeof saved === "object" && saved !== null ? (saved as Record<string, unknown>) : {};
    return Object.fromEntries(
      (manifest.settings ?? []).map((setting) => [
        setting.key,
        Object.hasOwn(values, setting.key) &&
        PluginCheck.settingValueProblem(setting, values[setting.key]) === undefined
          ? values[setting.key]
          : (setting.default ?? null),
      ]),
    );
  });

  const buildServer = (pluginId: string, entry: string) =>
    bundle(pluginId, { field: "server", entry, outName: "server.mjs", platform: "node" });

  const startWorker = Effect.fn("PluginHost.startWorker")(function* (
    pluginId: string,
    file: string,
    actionIds: ReadonlyArray<string>,
  ) {
    const ready = yield* Deferred.make<void, PluginError>();
    const existing = workers.get(pluginId);
    if (existing) return existing;
    const thread = yield* Effect.try({
      try: () =>
        new NodeWorkerThreads.Worker(WORKER_SOURCE, {
          eval: true,
          workerData: { file: NodeURL.pathToFileURL(file).href, api: { pluginId }, actionIds },
          resourceLimits: { maxOldGenerationSizeMb: 256 },
        }),
      catch: (error) =>
        new PluginError({ pluginId, reason: "server-failed", detail: detailOf(error) }),
    });
    thread.unref();
    const worker: PluginWorker = {
      thread,
      ready,
      pending: new Map(),
      progress: new Map(),
      children: new Set(),
      userWaits: new Set(),
      events: new Set(),
      nextId: 0,
    };
    workers.set(pluginId, worker);
    thread.on("message", (message: WorkerMessage) => {
      if (message.type === "ready") {
        Deferred.doneUnsafe(ready, Effect.void);
        return;
      }
      if (message.type === "failed") {
        stopWorker(pluginId, worker, `Server entry failed to start: ${message.error}`);
        return;
      }
      if (message.type === "api") {
        const fiber = runFork(
          handleApi(pluginId, message.op, message.args).pipe(
            Effect.match({
              onSuccess: (value) => ({ type: "api-reply", id: message.id, ok: true, value }),
              onFailure: (error) => ({ type: "api-reply", id: message.id, ok: false, error }),
            }),
            // A terminated worker has nobody left to answer.
            Effect.flatMap((reply) =>
              Effect.try({ try: () => thread.postMessage(reply), catch: () => undefined }),
            ),
            Effect.ignore,
          ),
        );
        if (message.op.startsWith("ui.")) {
          worker.userWaits.add(fiber);
          fiber.addObserver(() => worker.userWaits.delete(fiber));
        }
        return;
      }
      if (message.type === "storage") {
        const { id } = message;
        runFork(
          storage
            .handle(pluginId, message.operation, Array.isArray(message.args) ? message.args : [])
            .pipe(
              Effect.tapErrorTag("PluginStorageIoError", (error) =>
                Effect.logWarning("plugin storage call failed", { pluginId, error }),
              ),
              Effect.match({
                onSuccess: (value) => ({ type: "storage-reply", id, ok: true, value }),
                onFailure: (error) => ({
                  type: "storage-reply",
                  id,
                  ok: false,
                  error: error.message,
                }),
              }),
              Effect.flatMap((reply) => Effect.sync(() => thread.postMessage(reply))),
              Effect.ignore,
            ),
        );
        return;
      }
      if (message.type === "progress") {
        worker.progress.get(message.id)?.(message.message);
        return;
      }
      if (message.type === "spawned") {
        worker.children.add(message.pid);
        return;
      }
      if (message.type === "spawn-exited") {
        worker.children.delete(message.pid);
        return;
      }
      if (message.type === "subscribe") {
        worker.events.add(message.name);
        return;
      }
      if (message.type === "publish") {
        const key = `${pluginId}/${message.channel}`;
        latestValues.set(key, { value: message.value });
        const channel = channels.get(key);
        if (channel) PubSub.publishUnsafe(channel.updates, undefined);
        return;
      }
      const resume = worker.pending.get(message.id);
      worker.pending.delete(message.id);
      worker.progress.delete(message.id);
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

  const pluginFolders = Effect.fn("PluginHost.pluginFolders")(function* () {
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
    const draftsDir = path.join(config.pluginsDir, DRAFTS_FOLDER);
    const threads = yield* fs.readDirectory(draftsDir).pipe(Effect.orElseSucceed(() => []));
    const drafts = yield* Effect.forEach(
      threads.filter((folder) => DRAFT_THREAD_FOLDER.test(folder)),
      (folder) =>
        fs.readDirectory(path.join(draftsDir, folder)).pipe(
          Effect.orElseSucceed((): ReadonlyArray<string> => []),
          Effect.map((ids) =>
            ids
              .map((id) => `${id}@${folder}`)
              .filter((key) => pluginFolderOfKey(key) !== undefined),
          ),
        ),
      { concurrency: 4 },
    );
    return [...folders, ...drafts.flat().toSorted()];
  });

  /** Every source file with its mtime and size, or undefined when the folder is gone. */
  const sourceFiles = Effect.fn("PluginHost.sourceFiles")(function* (pluginId: string) {
    const root = dirOf(pluginId);
    const files: Array<{ readonly path: string; readonly mtime: number; readonly size: bigint }> =
      [];
    const walk: (relative: string) => Effect.Effect<void, PlatformError.PlatformError> = Effect.fn(
      "PluginHost.sourceFilesWalk",
    )(function* (relative: string) {
      const names = yield* fs.readDirectory(path.join(root, relative));
      for (const name of names.toSorted()) {
        if (name.startsWith(".") || name === "node_modules") continue;
        const child = relative === "" ? name : path.join(relative, name);
        const info = yield* fs.stat(path.join(root, child));
        if (info.type === "Directory") yield* walk(child);
        else if (info.type === "File") {
          files.push({
            path: child,
            mtime: info.mtime.valueOrUndefined?.getTime() ?? 0,
            size: info.size,
          });
        }
      }
    });
    const found = yield* walk("").pipe(
      Effect.as(true),
      // A folder deleted or replaced mid-walk is gone or rescanned on its next event.
      Effect.orElseSucceed(() => false),
    );
    return found ? files : undefined;
  });

  /** mtime and size of every source file, so duplicate or lost watch events cannot cause extra or missed builds. */
  const fingerprint = Effect.fn("PluginHost.fingerprint")(function* (pluginId: string) {
    const files = yield* sourceFiles(pluginId);
    if (files === undefined) return undefined;
    return NodeCrypto.createHash("sha1")
      .update(files.map((file) => `${file.path}:${file.mtime}:${file.size}`).join("\n"))
      .digest("hex")
      .slice(0, 16);
  });

  const installed = settings.getSettings.pipe(Effect.map(({ plugins }) => plugins.installed));
  const installRecord = (pluginId: string) =>
    installed.pipe(
      Effect.map((records) => (Object.hasOwn(records, pluginId) ? records[pluginId] : undefined)),
    );
  const isEnabled = (pluginId: string, projectId?: ProjectId) =>
    installRecord(pluginId).pipe(
      Effect.map((record) =>
        isPluginEnabledForProject(
          {
            disabled: record?.enabled === false,
            ...(record?.disabledIn ? { disabledIn: record.disabledIn } : {}),
          },
          projectId,
        ),
      ),
      Effect.orElseSucceed(() => true),
    );

  /** What `plugin_check` says about a brand; reads only the files it names. */
  const brandFindings = Effect.fn("PluginHost.brandFindings")(function* (
    pluginId: string,
    brand: PluginBrand,
  ) {
    const dir = dirOf(pluginId);
    const themeFiles = new Set([brand.theme, ...(brand.themes ?? [])].map(pluginBrandFilePath));
    const present = new Set<string>();
    const themes = new Map<string, PluginCheck.BrandThemeFile>();
    for (const file of pluginBrandFiles(brand)) {
      const info = yield* fs.stat(path.join(dir, file)).pipe(Effect.option);
      if (info._tag === "None" || info.value.type !== "File") continue;
      present.add(file);
      if (!themeFiles.has(file)) continue;
      const size = Number(info.value.size);
      const text =
        size <= MAX_THEME_FILE_BYTES
          ? yield* fs
              .readFileString(path.join(dir, file))
              .pipe(Effect.orElseSucceed(() => undefined))
          : undefined;
      themes.set(file, text === undefined ? { size } : { size, text });
    }
    // A draft's themes keep the kept plugin's ids, so check them under that id.
    const keptId = parseDraftPluginKey(pluginId)?.pluginId ?? pluginId;
    return PluginCheck.brandFindings({ pluginId: keptId, brand, present, themes });
  });

  /** A kept plugin's brand goes to clients only when its files check out, so none half-loads. */
  const withBrand = Effect.fn("PluginHost.withBrand")(function* (
    info: PluginInfo,
    preview = false,
  ) {
    const brand = info.manifest?.brand;
    if (brand === undefined || (!preview && parseDraftPluginKey(info.id) !== undefined))
      return info;
    const findings = yield* brandFindings(info.id, brand);
    if (findings.some((finding) => finding.level === "error")) return info;
    const url = (file: string) => pluginBrandFileUrl(info.id, file);
    return {
      ...info,
      brand: {
        name: brand.name,
        logoUrl: url(brand.logo),
        faviconUrl: url(brand.favicon ?? brand.logo),
        themeUrl: url(brand.theme),
        ...(brand.vocabulary === undefined ? {} : { vocabulary: brand.vocabulary }),
        ...(brand.themes === undefined
          ? {}
          : {
              themes: brand.themes.map((file) => ({
                id: pluginBrandThemeId(info.id, file),
                url: url(file),
              })),
            }),
        fonts: (brand.fonts ?? []).map((font) => ({
          family: font.family,
          url: url(font.file),
          ...(font.weight === undefined ? {} : { weight: font.weight }),
          ...(font.style === undefined ? {} : { style: font.style }),
        })),
      },
    } satisfies PluginInfo;
  });

  /** Loads the manifest and builds every entry, so a build error shows before anything opens. */
  const load = Effect.fn("PluginHost.load")(function* (pluginId: string, revision: string) {
    const manifest = yield* loadManifest(pluginId).pipe(Effect.result);
    const disabled = !(yield* isEnabled(pluginId));
    if (manifest._tag === "Failure") {
      return {
        id: pluginId,
        revision,
        error: manifest.failure.message,
        ...(disabled ? { disabled } : {}),
      } satisfies PluginInfo;
    }
    // A plugin that is off builds nothing, so turning off a broken one quiets it.
    if (disabled) {
      return { id: pluginId, revision, manifest: manifest.success, disabled } satisfies PluginInfo;
    }
    if (safeMode)
      return { id: pluginId, revision, manifest: manifest.success } satisfies PluginInfo;
    const { views = [], server, commandPaletteActions = [] } = manifest.success;
    const actionIds = commandPaletteActions.map((action) => action.id);
    const built = yield* Effect.forEach(
      views,
      (view, index) =>
        bundle(pluginId, {
          field: `views[${index}].entry`,
          entry: view.entry,
          outName: `view-${view.id}.js`,
          platform: "browser",
        }),
      { discard: true },
    ).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          if (server === undefined) {
            if (actionIds.length === 0) return;
            return yield* new PluginError({
              pluginId,
              reason: "no-server",
              detail: "Command palette actions require a server entry.",
            });
          }
          const { file } = yield* buildServer(pluginId, server);
          if (actionIds.length === 0) return;
          const worker = yield* startWorker(pluginId, file, requiredMethods(manifest.success));
          yield* Deferred.await(worker.ready).pipe(
            Effect.timeoutOrElse({
              duration: callTimeout,
              orElse: () => {
                stopWorker(pluginId, worker, "The server entry did not finish starting");
                return Effect.fail(new PluginError({ pluginId, reason: "timeout" }));
              },
            }),
          );
        }),
      ),
      Effect.result,
    );
    // A build error keeps the manifest, so the plugin is still listed by its name and views.
    return built._tag === "Failure"
      ? ({
          id: pluginId,
          revision,
          manifest: manifest.success,
          error: built.failure.message,
        } satisfies PluginInfo)
      : ({ id: pluginId, revision, manifest: manifest.success } satisfies PluginInfo);
  });

  /** Reloads the plugins whose source changed since their last load; `"all"` also finds new and removed folders. */
  const refresh = (ids: ReadonlySet<string> | "all") =>
    refreshLock
      .withPermits(1)(
        Effect.gen(function* () {
          const targets =
            ids === "all" ? new Set([...(yield* pluginFolders()), ...loaded.keys()]) : ids;
          const results = yield* Effect.forEach(
            targets,
            (id) =>
              Effect.gen(function* () {
                const previous = loaded.get(id);
                const revision = yield* fingerprint(id);
                if (revision === previous?.revision) return false;
                // Edited server code runs in a fresh worker on the next call.
                const worker = workers.get(id);
                if (previous && worker) endWorker(id, worker, "The plugin was reloaded");
                if (previous) {
                  failures.delete(id);
                  // Values the old code published may not fit the edited view.
                  for (const key of latestValues.keys()) {
                    if (key.startsWith(`${id}/`)) latestValues.delete(key);
                  }
                }
                if (revision === undefined) loaded.delete(id);
                else {
                  const info = yield* withBrand(yield* load(id, revision));
                  loaded.set(id, info);
                  // Open views keep their channels, so the edited server code starts for them now.
                  const server = info.manifest?.server;
                  if (
                    previous &&
                    server !== undefined &&
                    info.error === undefined &&
                    isViewed(id)
                  ) {
                    yield* buildServer(id, server).pipe(
                      Effect.flatMap(({ file }) =>
                        startWorker(id, file, requiredMethods(info.manifest)),
                      ),
                      Effect.ignore,
                    );
                  }
                }
                return true;
              }),
            { concurrency: 4 },
          );
          if (results.some(Boolean)) PubSub.publishUnsafe(changed, undefined);
        }),
      )
      .pipe(Effect.withSpan("PluginHost.refresh"));

  // Where Claude Code reads user skills for the server's own Claude, so an isolated server stays isolated.
  const claudeSkillsDir = resolveClaudeUserConfigDir().pipe(
    Effect.map(({ configRoot }) => path.join(configRoot, "skills")),
    Effect.provideService(ServerSettings.ServerSettingsService, settings),
    Effect.provideService(Path.Path, path),
    Effect.provideService(FileSystem.FileSystem, fs),
  );
  const fileExists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  /** A skill the plugin ships in `skills/<name>/`, or a connector's `SKILL.md` alone. */
  const skillSource = (pluginId: string, name: string) =>
    name.startsWith(CONNECTOR_SKILL_PREFIX)
      ? {
          file: path.join(
            config.connectorsDir,
            name.slice(CONNECTOR_SKILL_PREFIX.length),
            "SKILL.md",
          ),
        }
      : {
          folder: path.join(dirOf(pluginId), "skills", name),
          file: path.join(dirOf(pluginId), "skills", name, "SKILL.md"),
        };
  const withMissingSkills = Effect.fn("PluginHost.withMissingSkills")(function* (
    plugins: ReadonlyArray<PluginInfo>,
  ) {
    if (!plugins.some((plugin) => plugin.manifest?.skills?.length)) return plugins;
    const dir = yield* claudeSkillsDir.pipe(Effect.option);
    if (dir._tag === "None") return plugins;
    return yield* Effect.forEach(
      plugins,
      (plugin) =>
        Effect.gen(function* () {
          const missing: Array<{ name: string; shipped: boolean }> = [];
          for (const name of plugin.manifest?.skills ?? []) {
            if (yield* fileExists(path.join(dir.value, name, "SKILL.md"))) continue;
            missing.push({ name, shipped: yield* fileExists(skillSource(plugin.id, name).file) });
          }
          return missing.length > 0 ? { ...plugin, missingSkills: missing } : plugin;
        }),
      { concurrency: 4 },
    );
  });

  const snapshot = Effect.all([
    installed.pipe(Effect.orElseSucceed(() => undefined)),
    connectors.list(),
  ]).pipe(
    Effect.map(([records, connectorList]) =>
      [...loaded.values()]
        .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((info): PluginInfo => {
          const failure =
            installErrors.get(info.id) ??
            (info.error === undefined ? failures.get(info.id) : undefined);
          const record = records && Object.hasOwn(records, info.id) ? records[info.id] : undefined;
          const disabledIn = record?.disabledIn;
          const viewPlacements = record?.viewPlacements;
          const viewInputs = record?.viewInputs;
          const draft = parseDraftPluginKey(info.id);
          const named = info.manifest?.connectors ?? [];
          return {
            ...info,
            folder: dirOf(info.id),
            ...(draft === undefined ? {} : { draftThreadId: ThreadId.make(draft.threadId) }),
            ...(failure === undefined ? {} : { error: failure }),
            ...(disabledIn?.length ? { disabledIn } : {}),
            ...(viewPlacements ? { viewPlacements } : {}),
            ...(viewInputs ? { viewInputs } : {}),
            ...(safeMode ? { safeMode } : {}),
            ...(named.length > 0
              ? {
                  connectors: named.map(
                    (id) =>
                      connectorList.find((connector) => connector.id === id) ?? {
                        id,
                        connected: false,
                        hasSkill: false,
                        error: `connectors/${id} is missing`,
                      },
                  ),
                }
              : {}),
          };
        }),
    ),
    Effect.flatMap(withMissingSkills),
  );

  /** Sums file sizes under a folder; lstat so pnpm's symlinked node_modules are not followed. */
  const folderSize: (folder: string) => Effect.Effect<number> = Effect.fn("PluginHost.folderSize")(
    function* (folder: string) {
      const names = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
      const sizes = yield* Effect.forEach(
        names,
        (name) =>
          Effect.gen(function* () {
            const child = path.join(folder, name);
            const info = yield* fs.lstat(child).pipe(Effect.option);
            if (info._tag === "None") return 0;
            if (info.value.type === "Directory") return yield* folderSize(child);
            return info.value.type === "File" ? Number(info.value.size) : 0;
          }),
        { concurrency: 8 },
      );
      return sizes.reduce((total, size) => total + size, 0);
    },
  );

  const diskUse = Effect.fn("PluginHost.diskUse")(function* () {
    const folders = yield* pluginFolders();
    const sizes = yield* Effect.forEach(folders, (id) => folderSize(dirOf(id)), { concurrency: 4 });
    return Object.fromEntries(folders.map((id, index) => [id, sizes[index] ?? 0]));
  });

  const list = Effect.fn("PluginHost.list")(function* () {
    yield* refresh("all");
    return yield* snapshot;
  });

  const changes = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before reading so no change is lost.
      const subscription = yield* PubSub.subscribe(changed);
      const initial = yield* list();
      return Stream.concat(
        Stream.make(initial),
        Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => snapshot)),
      );
    }),
  ).pipe(Stream.scoped);

  // Connecting or disconnecting changes what views show, so the list goes out again.
  yield* connectors.changes.pipe(
    Stream.drop(1),
    Stream.runForEach(() => Effect.sync(() => PubSub.publishUnsafe(changed, undefined))),
    Effect.forkScoped,
  );

  // Dirty plugins collected by the watch callback and taken by the next debounced refresh.
  const dirty = new Set<string>();
  let rescanAll = true;
  const watchError = (cause: unknown) =>
    PlatformError.systemError({
      _tag: "Unknown",
      module: "FileSystem",
      method: "watch",
      pathOrDescriptor: config.pluginsDir,
      cause,
    });
  // Raw recursive watch: Effect's `fileSystem.watch` drops events without a filename.
  const watchEvents = Stream.callback<void, PlatformError.PlatformError>(
    (events) =>
      Effect.acquireRelease(
        Effect.try({
          try: () => {
            const watcher = NodeFS.watch(config.pluginsDir, { recursive: true }, (_, filename) => {
              const id = pluginIdOfWatchPath(filename);
              if (id === undefined) return;
              if (id === null) rescanAll = true;
              else dirty.add(id);
              Queue.offerUnsafe(events, undefined);
            });
            watcher.on("error", (error) =>
              Queue.failCauseUnsafe(events, Cause.fail(watchError(error))),
            );
            // The root was deleted or moved: fail so the watch restarts on a new root.
            watcher.on("close", () =>
              Queue.failCauseUnsafe(events, Cause.fail(watchError("watcher closed"))),
            );
            return watcher;
          },
          catch: watchError,
        }),
        (watcher) => Effect.sync(() => watcher.close()),
      ),
    { bufferSize: 1, strategy: "sliding" },
  );
  yield* fs.makeDirectory(config.pluginsDir, { recursive: true }).pipe(
    Effect.andThen(
      Effect.sync(() => {
        rescanAll = true;
      }),
    ),
    Effect.as(Stream.concat(Stream.make(undefined), watchEvents)),
    Stream.unwrap,
    Stream.tapError((error) => Effect.logWarning("plugin watcher failed; restarting", error)),
    Stream.retry(WATCH_RESTART),
    Stream.debounce(WATCH_DEBOUNCE),
    Stream.runForEach(() => {
      const targets = rescanAll ? "all" : new Set(dirty);
      rescanAll = false;
      dirty.clear();
      return refresh(targets);
    }),
    Effect.forkScoped,
  );

  const ensureEnabled = Effect.fn("PluginHost.ensureEnabled")(function* (
    pluginId: string,
    projectId?: ProjectId,
  ) {
    if (safeMode) {
      return yield* new PluginError({ pluginId, reason: "disabled", detail: "Safe mode is on" });
    }
    if (!(yield* isEnabled(pluginId, projectId))) {
      return yield* new PluginError({ pluginId, reason: "disabled" });
    }
  });

  const buildView = Effect.fn("PluginHost.buildView")(function* (
    pluginId: string,
    viewId: string,
    projectId?: ProjectId,
    placement?: PluginViewPlacement,
  ) {
    const manifest = yield* loadManifest(pluginId);
    yield* ensureEnabled(pluginId, projectId);
    const index = manifest.views?.findIndex((view) => view.id === viewId) ?? -1;
    const view = manifest.views?.[index];
    if (!view) {
      return yield* new PluginError({ pluginId, reason: "not-found", detail: `view ${viewId}` });
    }
    if (placement !== undefined && !view.placements.includes(placement)) {
      return yield* new PluginError({
        pluginId,
        reason: "not-found",
        detail: `view ${viewId} is not declared for ${placement}. Available placements: ${view.placements.join(", ")}.`,
      });
    }
    const { text } = yield* bundle(pluginId, {
      field: `views[${index}].entry`,
      entry: view.entry,
      outName: `view-${view.id}.js`,
      platform: "browser",
    });
    return text;
  });

  /** Sends one method call to the plugin's worker, starting it if needed. */
  const request = Effect.fn("PluginHost.request")(function* (
    pluginId: string,
    manifest: PluginManifest & { readonly server: string },
    method: string,
    input: unknown,
    options: {
      readonly timeout: Duration.Input;
      readonly timeoutDetail?: string;
      readonly onProgress?: (message: string) => void;
      readonly threadId?: string;
    },
  ) {
    const worker =
      workers.get(pluginId) ??
      (yield* buildServer(pluginId, manifest.server).pipe(
        Effect.flatMap(({ file }) => startWorker(pluginId, file, requiredMethods(manifest))),
      ));
    const id = worker.nextId++;
    const reply = Effect.callback<unknown, PluginError>((resume) => {
      worker.pending.set(id, resume);
      if (options.onProgress) worker.progress.set(id, options.onProgress);
      worker.thread.postMessage({ id, method, input, threadId: options.threadId });
      return Effect.sync(() => {
        worker.pending.delete(id);
        worker.progress.delete(id);
      });
    });
    // Waiting on the user (api.ui.requestInput) does not count; the limit restarts after it.
    const expired = Effect.sleep(options.timeout).pipe(
      Effect.repeat({ while: () => worker.userWaits.size > 0 }),
    );
    const answer = yield* Effect.raceFirst(
      Effect.asSome(reply),
      Effect.as(expired, Option.none<unknown>()),
    );
    if (Option.isSome(answer)) return answer.value;
    stopWorker(pluginId, worker, `A call to ${method} did not answer in time`);
    return yield* new PluginError({
      pluginId,
      reason: "timeout",
      ...(options.timeoutDetail ? { detail: options.timeoutDetail } : {}),
    });
  });

  const callAgentTool = Effect.fn("PluginHost.callAgentTool")(function* (
    input: {
      readonly pluginId: string;
      readonly tool: string;
      readonly input: unknown;
      readonly projectId?: ProjectId;
      readonly threadId?: string;
    },
    onProgress?: (message: string) => void,
  ) {
    const { pluginId } = input;
    const manifest = yield* loadManifest(pluginId);
    yield* ensureEnabled(pluginId, input.projectId);
    const tool = manifest.agentTools?.find((candidate) => candidate.name === input.tool);
    if (!tool) {
      return yield* new PluginError({ pluginId, reason: "not-found", detail: input.tool });
    }
    if (manifest.server === undefined) {
      return yield* new PluginError({ pluginId, reason: "no-server" });
    }
    const invalid = PluginToolInput.toolInputError(tool.input, input.input);
    if (invalid !== undefined) {
      return yield* new PluginError({ pluginId, reason: "invalid-input", detail: invalid });
    }
    const value = yield* request(
      pluginId,
      { ...manifest, server: manifest.server },
      tool.name,
      input.input,
      {
        timeout: agentToolTimeLimit,
        timeoutDetail: `${tool.name} ran past the ${Duration.format(agentToolTimeLimit)} limit and was stopped. Longer work belongs in a workflow.`,
        ...(onProgress ? { onProgress } : {}),
        ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
      },
    ).pipe(
      // A stopped turn ends the worker, which is the only way to stop code stuck in a loop.
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          const worker = workers.get(pluginId);
          if (worker) endWorker(pluginId, worker, `${tool.name} was cancelled`);
        }),
      ),
    );
    if (failures.delete(pluginId)) PubSub.publishUnsafe(changed, undefined);
    return value;
  });

  const call = Effect.fn("PluginHost.call")(function* (input: PluginCallInput) {
    const { pluginId, actionRevision } = input;
    const manifest = yield* loadManifest(pluginId);
    yield* ensureEnabled(pluginId, input.projectId);
    if (manifest.server === undefined) {
      return yield* new PluginError({ pluginId, reason: "no-server" });
    }
    if (actionRevision !== undefined) {
      yield* refresh(new Set([pluginId]));
      const info = loaded.get(pluginId);
      if (
        info?.revision !== actionRevision ||
        info.disabled ||
        !info.manifest?.commandPaletteActions?.some((action) => action.id === input.method)
      ) {
        return yield* new PluginError({ pluginId, reason: "not-found", detail: input.method });
      }
      const failure = info.error ?? failures.get(pluginId);
      if (failure !== undefined) {
        return yield* new PluginError({ pluginId, reason: "server-failed", detail: failure });
      }
    }
    const value = yield* request(
      pluginId,
      { ...manifest, server: manifest.server },
      input.method,
      input.input,
      { timeout: callTimeout },
    );
    if (failures.delete(pluginId)) PubSub.publishUnsafe(changed, undefined);
    return value;
  });

  /** The kept plugin folder for a client-sent id, or not-found; never a path outside `pluginsDir`. */
  const pluginFolder = Effect.fn("PluginHost.pluginFolder")(function* (pluginId: string) {
    const folder = dirOf(pluginId);
    const info =
      pluginFolderOfKey(pluginId) === undefined
        ? undefined
        : yield* fs.stat(folder).pipe(Effect.option);
    if (info?._tag !== "Some" || info.value.type !== "Directory") {
      return yield* new PluginError({ pluginId, reason: "not-found" });
    }
    return folder;
  });

  const writeFailed = (pluginId: string) => (cause: unknown) =>
    new PluginError({ pluginId, reason: "write-failed", detail: detailOf(cause) });

  /** Stops the plugin's worker and waits for it, so no thread holds its files. */
  const stopPlugin = (pluginId: string, reason: string) =>
    Effect.suspend(() => {
      const worker = workers.get(pluginId);
      failures.delete(pluginId);
      installErrors.delete(pluginId);
      loaded.delete(pluginId);
      if (!worker) return Effect.void;
      endWorker(pluginId, worker, reason);
      return Effect.promise(() => worker.thread.terminate()).pipe(Effect.ignore);
    });

  const setEnabled = Effect.fn("PluginHost.setEnabled")(function* (input: PluginSetEnabledInput) {
    const { pluginId, enabled } = input;
    yield* pluginFolder(pluginId);
    const record = yield* installRecord(pluginId).pipe(Effect.mapError(writeFailed(pluginId)));
    yield* settings
      .updateSettings({
        plugins: {
          installed: { [pluginId]: { fromMarketplace: false, ...record, enabled } },
        },
      })
      .pipe(Effect.mapError(writeFailed(pluginId)));
    // Forget the last load so the next refresh rebuilds it (on) or skips its builds (off).
    yield* refreshLock.withPermits(1)(stopPlugin(pluginId, "The plugin was turned off"));
    yield* refresh(new Set([pluginId]));
  }, mutationLock.withPermits(1));

  const setSafeMode = Effect.fn("PluginHost.setSafeMode")(function* (enabled: boolean) {
    if (safeMode === enabled) return;
    safeMode = enabled;
    // Every plugin loads again: on, nothing builds or runs; off, each builds as usual.
    yield* refreshLock.withPermits(1)(
      Effect.forEach([...loaded.keys()], (id) => stopPlugin(id, "Safe mode was turned on"), {
        discard: true,
      }),
    );
    yield* refresh("all");
    PubSub.publishUnsafe(changed, undefined);
  }, mutationLock.withPermits(1));

  const settingsOf = Effect.fn("PluginHost.settings")(function* (pluginId: string) {
    const manifest = yield* loadManifest(pluginId);
    return yield* readSettings(pluginId, manifest).pipe(
      Effect.mapError(
        (error) => new PluginError({ pluginId, reason: "write-failed", detail: error.message }),
      ),
    );
  });

  const setSetting = Effect.fn("PluginHost.setSetting")(function* ({
    pluginId,
    key,
    value,
  }: PluginSetSettingInput) {
    const manifest = yield* loadManifest(pluginId);
    const setting = manifest.settings?.find((candidate) => candidate.key === key);
    if (setting === undefined) {
      return yield* new PluginError({ pluginId, reason: "not-found", detail: `setting ${key}` });
    }
    const problem = PluginCheck.settingValueProblem(setting, value);
    if (problem !== undefined) {
      return yield* new PluginError({
        pluginId,
        reason: "invalid-input",
        detail: `${key}: ${problem}`,
      });
    }
    const saved = yield* storage
      .handle(pluginId, "get", ["plugin", SETTINGS_STORAGE_KEY])
      .pipe(Effect.mapError(writeFailed(pluginId)));
    yield* storage
      .handle(pluginId, "set", [
        "plugin",
        SETTINGS_STORAGE_KEY,
        { ...(typeof saved === "object" && saved !== null ? saved : {}), [key]: value },
      ])
      .pipe(Effect.mapError(writeFailed(pluginId)));
  }, mutationLock.withPermits(1));

  const installSkill = Effect.fn("PluginHost.installSkill")(function* ({
    pluginId,
    skill,
  }: PluginInstallSkillInput) {
    const manifest = yield* loadManifest(pluginId);
    // Only names from plugin.json, which are kebab-case: never a path.
    if (!manifest.skills?.includes(skill)) {
      return yield* new PluginError({
        pluginId,
        reason: "not-found",
        detail: `skill ${skill} is not listed in "skills"`,
      });
    }
    const source = skillSource(pluginId, skill);
    if (!(yield* fileExists(source.file))) {
      return yield* new PluginError({
        pluginId,
        reason: "not-found",
        detail: `skill ${skill} is not shipped`,
      });
    }
    const target = path.join(
      yield* claudeSkillsDir.pipe(Effect.mapError(writeFailed(pluginId))),
      skill,
    );
    yield* (
      source.folder === undefined
        ? fs
            .makeDirectory(target, { recursive: true })
            .pipe(Effect.andThen(fs.copyFile(source.file, path.join(target, "SKILL.md"))))
        : fs.copy(source.folder, target, { overwrite: true })
    ).pipe(Effect.mapError(writeFailed(pluginId)));
    PubSub.publishUnsafe(changed, undefined);
  });

  const setProjectEnabled = Effect.fn("PluginHost.setProjectEnabled")(
    function* ({ pluginId, projectId, enabled }: PluginSetProjectEnabledInput) {
      yield* pluginFolder(pluginId);
      const record = yield* installRecord(pluginId).pipe(Effect.mapError(writeFailed(pluginId)));
      const disabledIn = record?.disabledIn ?? [];
      if (enabled === !disabledIn.includes(projectId)) return;

      yield* settings
        .updateSettings({
          plugins: {
            installed: {
              [pluginId]: {
                fromMarketplace: false,
                enabled: true,
                ...record,
                disabledIn: enabled
                  ? disabledIn.filter((id) => id !== projectId)
                  : [...disabledIn, projectId],
              },
            },
          },
        })
        .pipe(Effect.mapError(writeFailed(pluginId)));
      PubSub.publishUnsafe(changed, undefined);
    },
    Effect.uninterruptible,
    mutationLock.withPermits(1),
  );

  const setViewPlacements = Effect.fn("PluginHost.setViewPlacements")(
    function* ({ pluginId, viewId, placements, input }: PluginSetViewPlacementsInput) {
      yield* pluginFolder(pluginId);
      if (input !== undefined) {
        const tooLarge = new PluginError({
          pluginId,
          reason: "invalid-input",
          detail: `input must be JSON of at most ${PLUGIN_SHOW_MAX_INPUT_BYTES} bytes`,
        });
        const json = yield* encodeJson(input).pipe(Effect.mapError(() => tooLarge));
        if (new TextEncoder().encode(json).byteLength > PLUGIN_SHOW_MAX_INPUT_BYTES) {
          return yield* tooLarge;
        }
      }
      const view = loaded.get(pluginId)?.manifest?.views?.find(({ id }) => id === viewId);
      if (!view) {
        return yield* new PluginError({ pluginId, reason: "not-found", detail: `view ${viewId}` });
      }
      const chosen = view.placements.filter((placement) => placements.includes(placement));
      if (chosen.length === 0) {
        return yield* new PluginError({
          pluginId,
          reason: "not-found",
          detail: `${viewId} allows only ${view.placements.join(", ")}`,
        });
      }
      const record = yield* installRecord(pluginId).pipe(Effect.mapError(writeFailed(pluginId)));
      // Choosing every allowed placement drops the entry, so a later placement the view adds shows too.
      const { viewPlacements: previous, ...rest } = record ?? {};
      const { [viewId]: _replaced, ...others } = previous ?? {};
      const viewPlacements =
        chosen.length === view.placements.length ? others : { ...others, [viewId]: chosen };
      yield* settings
        .updateSettings({
          plugins: {
            installed: {
              [pluginId]: {
                fromMarketplace: false,
                enabled: true,
                ...rest,
                ...(Object.keys(viewPlacements).length > 0 ? { viewPlacements } : {}),
                ...(input === undefined
                  ? {}
                  : { viewInputs: { ...record?.viewInputs, [viewId]: input } }),
              },
            },
          },
        })
        .pipe(Effect.mapError(writeFailed(pluginId)));
      PubSub.publishUnsafe(changed, undefined);
    },
    Effect.uninterruptible,
    mutationLock.withPermits(1),
  );

  const remove = Effect.fn("PluginHost.remove")(function* (pluginId: string) {
    const folder = yield* pluginFolder(pluginId);
    yield* refreshLock.withPermits(1)(
      Effect.gen(function* () {
        yield* stopPlugin(pluginId, "The plugin was deleted");
        // A symlinked plugin loses only its link, not the folder it points to.
        yield* fs.remove(folder, { recursive: true }).pipe(Effect.mapError(writeFailed(pluginId)));
        yield* fs
          .remove(path.join(config.pluginCacheDir, pluginId), { recursive: true })
          .pipe(Effect.ignore);
        yield* storage.removePlugin(pluginId).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("plugin storage cleanup failed", { pluginId, error }),
          ),
          Effect.ignore,
        );
      }),
    );
    PubSub.publishUnsafe(changed, undefined);
    if (
      (yield* installRecord(pluginId).pipe(Effect.mapError(writeFailed(pluginId)))) !== undefined
    ) {
      yield* settings
        .updateSettings({ plugins: { installed: { [pluginId]: null } } })
        .pipe(Effect.mapError(writeFailed(pluginId)));
    }
  }, mutationLock.withPermits(1));

  const channel = (input: PluginChannelInput) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const manifest = yield* loadManifest(input.pluginId);
        yield* ensureEnabled(input.pluginId);
        const key = `${input.pluginId}/${input.channel}`;
        // One pending signal is enough: a burst collapses into a single read of the last value.
        const entry = channels.get(key) ?? {
          pluginId: input.pluginId,
          updates: yield* PubSub.sliding<void>(1),
          viewers: 0,
        };
        channels.set(key, entry);
        // Subscribe before reading the last value so no publish is lost.
        const subscription = yield* PubSub.subscribe(entry.updates);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            entry.viewers += 1;
          }),
          () =>
            Effect.sync(() => {
              entry.viewers -= 1;
            }),
        );
        if (manifest.server !== undefined && !workers.has(input.pluginId)) {
          // A server that cannot start shows as failed in the plugin list; the view just gets no values.
          yield* buildServer(input.pluginId, manifest.server).pipe(
            Effect.flatMap(({ file }) =>
              startWorker(input.pluginId, file, requiredMethods(manifest)),
            ),
            Effect.ignore,
          );
        }
        return Stream.concat(Stream.make(undefined), Stream.fromSubscription(subscription)).pipe(
          Stream.throttle({
            cost: () => 1,
            units: 1,
            duration: CHANNEL_PUSH_INTERVAL,
            strategy: "shape",
          }),
          // Read when sending, so a value replaced while throttled is never sent.
          Stream.filterMap(() => {
            const latest = latestValues.get(key);
            return latest ? Result.succeed(latest.value) : Result.failVoid;
          }),
        );
      }),
    ).pipe(Stream.scoped, Stream.withSpan("PluginHost.channel"));

  /** Every file under the plugin folder, `node_modules` included; lstat so symlinks are not followed. */
  const folderFiles: (
    root: string,
    relative?: string,
  ) => Effect.Effect<ReadonlyArray<PluginCheck.PluginFolderFile>> = Effect.fn(
    "PluginHost.folderFiles",
  )(function* (root: string, relative = "") {
    const names = yield* fs
      .readDirectory(path.join(root, relative))
      .pipe(Effect.orElseSucceed(() => []));
    const nested = yield* Effect.forEach(
      // Dot folders at the top are tooling (.git), not plugin content.
      names.filter((name) => relative !== "" || !name.startsWith(".")),
      (name) =>
        Effect.gen(function* () {
          const child = relative === "" ? name : `${relative}/${name}`;
          const info = yield* fs.lstat(path.join(root, child)).pipe(Effect.option);
          if (info._tag === "None") return [];
          if (info.value.type === "Directory") return yield* folderFiles(root, child);
          return info.value.type === "File"
            ? [{ relative: child, size: Number(info.value.size) }]
            : [];
        }),
      { concurrency: 8 },
    );
    return nested.flat();
  });

  const check = Effect.fn("PluginHost.check")(function* (pluginId: string) {
    const folder = yield* pluginFolder(pluginId);
    const findings: Array<PluginCheck.PluginCheckFinding> = [];
    const manifest = yield* loadManifest(pluginId).pipe(Effect.result);
    if (manifest._tag === "Failure") {
      findings.push({
        level: "error",
        where: PLUGIN_MANIFEST_FILE_NAME,
        message: manifest.failure.detail ?? manifest.failure.message,
      });
    } else {
      const { views = [], server } = manifest.success;
      const targets = [
        ...views.map((view, index) => ({
          field: `views[${index}].entry`,
          entry: view.entry,
          outName: `view-${view.id}.js`,
          platform: "browser" as const,
        })),
        ...(server === undefined
          ? []
          : [{ field: "server", entry: server, outName: "server.mjs", platform: "node" as const }]),
      ];
      let builtServer: string | undefined;
      for (const target of targets) {
        const built = yield* bundle(pluginId, target).pipe(Effect.result);
        if (built._tag === "Failure") {
          findings.push({
            level: "error",
            where: target.field,
            message: built.failure.detail ?? built.failure.message,
          });
        } else if (target.field === "server") builtServer = built.success.file;
      }
      findings.push(...PluginCheck.agentToolFindings(pluginId, manifest.success.agentTools ?? []));
      findings.push(...PluginCheck.toolCallDisplayFindings(manifest.success));
      findings.push(...PluginCheck.pendingInteractionFindings(manifest.success));
      findings.push(...PluginCheck.codeFenceRendererFindings(manifest.success));
      findings.push(...PluginCheck.settingsFindings(manifest.success));
      if (manifest.success.brand !== undefined) {
        findings.push(...(yield* brandFindings(pluginId, manifest.success.brand)));
      }
      const methods = requiredMethods(manifest.success);
      if (methods.length > 0 && server === undefined) {
        findings.push({
          level: "error",
          where: "server",
          message: "agent tools and command palette actions need a server entry.",
        });
      }
      // Loads the server entry (not a call) to find declared methods it does not return.
      if (methods.length > 0 && builtServer !== undefined) {
        const started = yield* startWorker(pluginId, builtServer, methods).pipe(
          Effect.flatMap((worker) =>
            Deferred.await(worker.ready).pipe(
              Effect.timeoutOrElse({
                duration: callTimeout,
                orElse: () =>
                  Effect.fail(
                    new PluginError({
                      pluginId,
                      reason: "timeout",
                      detail: "The server entry did not finish starting",
                    }),
                  ),
              }),
            ),
          ),
          Effect.result,
        );
        if (started._tag === "Failure") {
          findings.push({
            level: "error",
            where: "server",
            message: started.failure.detail ?? started.failure.message,
          });
        }
      }
    }
    const files = yield* folderFiles(folder);
    if (manifest._tag === "Success")
      findings.push(...PluginCheck.workflowFindings(manifest.success, files));
    const packageJson = files.some((file) => file.relative === "package.json")
      ? yield* fs
          .readFileString(path.join(folder, "package.json"))
          .pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    findings.push(
      ...PluginCheck.folderFindings({
        pluginId,
        folder,
        files,
        ...(packageJson === undefined ? {} : { packageJson }),
        ...(manifest._tag === "Success"
          ? {
              skills: manifest.success.skills ?? [],
              connectors: manifest.success.connectors ?? [],
            }
          : {}),
      }),
    );
    return { folder, findings };
  });

  const reload = Effect.fn("PluginHost.reload")(function* (pluginId: string) {
    yield* pluginFolder(pluginId);
    // A stale revision makes the refresh end the worker and rebuild, restarting it for open views.
    yield* refreshLock.withPermits(1)(
      Effect.sync(() => {
        installErrors.delete(pluginId);
        const previous = loaded.get(pluginId);
        if (previous) loaded.set(pluginId, { ...previous, revision: "" });
      }),
    );
    yield* refresh(new Set([pluginId]));
    const info = (yield* snapshot).find((plugin) => plugin.id === pluginId);
    if (!info) return yield* new PluginError({ pluginId, reason: "not-found" });
    return info;
  });

  const draftParts = (key: string) => {
    const draft = parseDraftPluginKey(key);
    return draft !== undefined && pluginFolderOfKey(key) !== undefined
      ? Effect.succeed(draft)
      : Effect.fail(new PluginError({ pluginId: key, reason: "not-found", detail: "not a draft" }));
  };

  const removeEmptyThreadFolder = Effect.fn("PluginHost.removeEmptyThreadFolder")(function* (
    threadId: string,
  ) {
    const folder = path.join(config.pluginsDir, DRAFTS_FOLDER, threadFolder(threadId));
    const left = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => ["?"]));
    if (left.length === 0) yield* fs.remove(folder, { recursive: true }).pipe(Effect.ignore);
  });

  const createDraft = Effect.fn("PluginHost.createDraft")(function* (
    threadId: string,
    pluginId: string,
  ) {
    const key = draftPluginKey(pluginId, threadId);
    if (pluginFolderOfKey(key) === undefined) {
      return yield* new PluginError({ pluginId: key, reason: "not-found", detail: "invalid id" });
    }
    const folder = dirOf(key);
    if (!(yield* fs.exists(folder).pipe(Effect.orElseSucceed(() => false)))) {
      const kept = dirOf(pluginId);
      const copyKept = yield* fs
        .exists(path.join(kept, PLUGIN_MANIFEST_FILE_NAME))
        .pipe(Effect.orElseSucceed(() => false));
      yield* fs.makeDirectory(path.dirname(folder), { recursive: true }).pipe(
        // Editing a kept plugin works on a copy; the kept one keeps running until Keep.
        Effect.andThen(copyKept ? fs.copy(kept, folder) : fs.makeDirectory(folder)),
        Effect.mapError(writeFailed(key)),
      );
    }
    yield* refresh(new Set([key]));
    return { pluginId: key, folder };
  });

  const keepDraft = Effect.fn("PluginHost.keepDraft")(function* (input: PluginKeepDraftInput) {
    const key = input.pluginId;
    const draft = yield* draftParts(key);
    const folder = yield* pluginFolder(key);
    const target = dirOf(draft.pluginId);
    const exists = yield* fs.exists(target).pipe(Effect.orElseSucceed(() => false));
    if (exists && input.overwrite !== true) {
      return yield* new PluginError({ pluginId: draft.pluginId, reason: "already-exists" });
    }
    yield* refreshLock.withPermits(1)(
      Effect.gen(function* () {
        yield* stopPlugin(key, "The draft was kept");
        if (exists) {
          // The kept plugin's storage stays: a draft copy only ever wrote to its own scratch storage.
          yield* stopPlugin(draft.pluginId, "A draft replaced the plugin");
          yield* fs.remove(target, { recursive: true }).pipe(Effect.mapError(writeFailed(key)));
        }
        yield* fs.rename(folder, target).pipe(Effect.mapError(writeFailed(key)));
        yield* fs
          .remove(path.join(config.pluginCacheDir, key), { recursive: true })
          .pipe(Effect.ignore);
        yield* storage.removePlugin(key).pipe(Effect.ignore);
        yield* removeEmptyThreadFolder(draft.threadId);
      }),
    );
    yield* refresh(new Set([key, draft.pluginId]));
    return { pluginId: draft.pluginId };
  }, mutationLock.withPermits(1));

  const install = Effect.fn("PluginHost.install")(function* (input: {
    readonly folder: string;
    readonly pluginId: string;
    readonly overwrite: boolean;
    readonly installError?: string;
  }) {
    const { pluginId } = input;
    if (!isPluginFolderName(pluginId)) {
      return yield* new PluginError({ pluginId, reason: "invalid-manifest", detail: "invalid id" });
    }
    const target = dirOf(pluginId);
    const exists = yield* fs.exists(target).pipe(Effect.orElseSucceed(() => false));
    if (exists && !input.overwrite) {
      return yield* new PluginError({ pluginId, reason: "already-exists" });
    }
    yield* refreshLock.withPermits(1)(
      Effect.gen(function* () {
        yield* stopPlugin(pluginId, "The plugin was replaced");
        if (exists) {
          yield* fs
            .remove(target, { recursive: true })
            .pipe(Effect.mapError(writeFailed(pluginId)));
        }
        yield* fs.rename(input.folder, target).pipe(Effect.mapError(writeFailed(pluginId)));
        yield* fs
          .remove(path.join(config.pluginCacheDir, pluginId), { recursive: true })
          .pipe(Effect.ignore);
        if (input.installError !== undefined) installErrors.set(pluginId, input.installError);
      }),
    );
    yield* refresh(new Set([pluginId]));
  }, mutationLock.withPermits(1));

  const discardDraft = Effect.fn("PluginHost.discardDraft")(function* (key: string) {
    const draft = yield* draftParts(key);
    yield* remove(key);
    yield* removeEmptyThreadFolder(draft.threadId);
  });

  const removeOldDrafts = Effect.fn("PluginHost.removeOldDrafts")(function* () {
    const cutoff = (yield* Clock.currentTimeMillis) - OLD_DRAFT_AGE_MS;
    const drafts = (yield* pluginFolders()).filter((key) => parseDraftPluginKey(key) !== undefined);
    // The folder's own mtime counts too, so a draft with no files yet is not old.
    const old = yield* Effect.filter(drafts, (key) =>
      Effect.gen(function* () {
        const files = yield* sourceFiles(key);
        const folder = yield* fs.stat(dirOf(key)).pipe(Effect.option);
        if (files === undefined || Option.isNone(folder)) return false;
        const changed = [
          folder.value.mtime.valueOrUndefined?.getTime() ?? 0,
          ...files.map((f) => f.mtime),
        ];
        return changed.every((mtime) => mtime < cutoff);
      }),
    );
    yield* Effect.forEach(old, (key) => discardDraft(key).pipe(Effect.ignore), { discard: true });
    return old.length;
  });

  const removeThreadDrafts = Effect.fn("PluginHost.removeThreadDrafts")(function* (
    threadId: string,
  ) {
    const folder = threadFolder(threadId);
    if (!DRAFT_THREAD_FOLDER.test(folder)) return;
    const ids = yield* fs
      .readDirectory(path.join(config.pluginsDir, DRAFTS_FOLDER, folder))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    yield* Effect.forEach(
      ids.filter(isPluginFolderName),
      (id) => discardDraft(draftPluginKey(id, threadId)).pipe(Effect.ignore),
      { discard: true },
    );
    yield* removeEmptyThreadFolder(threadId);
  });

  const setConnectorCredential = Effect.fn("PluginHost.setConnectorCredential")(function* ({
    connectorId,
    credential,
  }: ConnectorSetInput) {
    if (credential === null) return yield* connectors.disconnect(connectorId);
    return yield* connectors.connect({ connectorId, credential });
  });

  const provideApi = Effect.fn("PluginHost.provideApi")(function* (
    namespace: string,
    handler: PluginApiHandler,
  ) {
    apiProviders.set(namespace, handler);
  });

  const declaresEvent = (info: PluginInfo, name: string) =>
    !failures.has(info.id) &&
    info.error === undefined &&
    info.manifest?.server !== undefined &&
    info.manifest.events?.some((event) => event === name) === true;

  /** Waits for the worker to finish starting, so its `api.on` subscriptions are known, then posts. */
  const deliverEvent = Effect.fn("PluginHost.deliverEvent")(function* (
    pluginId: string,
    name: string,
    payload: unknown,
  ) {
    let worker = workers.get(pluginId);
    const info = loaded.get(pluginId);
    if (worker === undefined) {
      if (info === undefined || !declaresEvent(info, name) || !(yield* isEnabled(pluginId))) return;
      const manifest = info.manifest!;
      worker = yield* buildServer(pluginId, manifest.server!).pipe(
        Effect.flatMap(({ file }) => startWorker(pluginId, file, requiredMethods(manifest))),
      );
    }
    yield* Deferred.await(worker.ready);
    if (!worker.events.has(name)) return;
    const thread = worker.thread;
    // A worker that is stopping has nobody left to notify.
    yield* Effect.try({
      try: () => thread.postMessage({ type: "event", name, payload }),
      catch: () => undefined,
    }).pipe(Effect.ignore);
  });

  const emit = Effect.fn("PluginHost.emit")(function* (name: string, payload: unknown) {
    const targets = new Set([
      ...workers.keys(),
      ...[...loaded.values()].filter((info) => declaresEvent(info, name)).map((info) => info.id),
    ]);
    yield* Effect.forEach(
      targets,
      (pluginId) =>
        deliverEvent(pluginId, name, payload).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("delivering a plugin event failed", { pluginId, error }),
          ),
          Effect.ignore,
        ),
      { concurrency: "unbounded", discard: true },
    );
  });

  const bundledDir = options.bundledPluginsDir;
  const bundledIds =
    bundledDir === undefined
      ? []
      : (yield* fs.readDirectory(bundledDir).pipe(Effect.orElseSucceed(() => []))).filter(
          (name) => pluginFolderOfKey(name) !== undefined,
        );
  // A dot file, so the watcher, exports and the plugin list all skip it.
  const seededMarker = (pluginId: string) => path.join(config.pluginsDir, `.seeded-${pluginId}`);
  const copyBundled = Effect.fn("PluginHost.copyBundled")(function* (pluginId: string) {
    if (bundledDir === undefined) return;
    yield* seedBundledPlugin({
      source: path.join(bundledDir, pluginId),
      target: dirOf(pluginId),
      marker: seededMarker(pluginId),
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
  });
  yield* fs.makeDirectory(config.pluginsDir, { recursive: true }).pipe(Effect.ignore);
  yield* Effect.forEach(
    bundledIds,
    (pluginId) =>
      copyBundled(pluginId).pipe(
        Effect.catch((error) =>
          Effect.logWarning("could not seed a bundled plugin", { pluginId, error }),
        ),
      ),
    { discard: true },
  );

  const restoreBundled = Effect.fn("PluginHost.restoreBundled")(function* (pluginId: string) {
    if (!bundledIds.includes(pluginId)) {
      return yield* new PluginError({ pluginId, reason: "not-found" });
    }
    if (!(yield* fileExists(dirOf(pluginId)))) {
      yield* fs
        .remove(seededMarker(pluginId), { force: true })
        .pipe(Effect.mapError(writeFailed(pluginId)));
    }
    yield* copyBundled(pluginId).pipe(Effect.mapError(writeFailed(pluginId)));
    yield* refresh(new Set([pluginId]));
  }, mutationLock.withPermits(1));

  const previewBrand = Effect.fn("PluginHost.previewBrand")(function* (pluginId: string) {
    const info = (yield* list()).find((plugin) => plugin.id === pluginId);
    return info === undefined ? undefined : (yield* withBrand(info, true)).brand;
  });

  const brandFile = (pluginId: string, file: string, preview = false) =>
    Effect.sync(() => {
      const brand = loaded.get(pluginId)?.manifest?.brand;
      return brand !== undefined &&
        (preview || parseDraftPluginKey(pluginId) === undefined) &&
        pluginBrandFiles(brand).includes(file)
        ? path.join(dirOf(pluginId), file)
        : undefined;
    });

  return PluginHost.of({
    createDraft,
    keepDraft,
    install,
    discardDraft,
    removeThreadDrafts,
    removeOldDrafts,
    callAgentTool,
    check,
    restoreBundled,
    brandFile,
    previewBrand,
    reload,
    list,
    diskUse,
    changes,
    buildView,
    call,
    setEnabled,
    setSafeMode,
    installSkill,
    settings: settingsOf,
    setSetting,
    setProjectEnabled,
    setViewPlacements,
    remove,
    channel,
    setConnectorCredential,
    provideApi,
    emit,
  });
});

/** Plugins shipped with the build: beside the bundle in `dist/`, or `apps/server/` in the repo. */
const findBundledPluginsDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* Effect.findFirst(
    [
      path.join(import.meta.dirname, "bundled-plugins"),
      path.join(import.meta.dirname, "../../bundled-plugins"),
    ],
    (dir) => fs.exists(dir).pipe(Effect.orElseSucceed(() => false)),
  );
  return Option.getOrUndefined(found);
});

// Connectors live behind the host: credentials stay on the main side, next to the workers.
export const layer = Layer.effect(
  PluginHost,
  findBundledPluginsDir.pipe(
    Effect.flatMap((dir) => make(dir === undefined ? {} : { bundledPluginsDir: dir })),
  ),
).pipe(Layer.provide(Connectors.layer));
