import type { PluginInfo } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as WorkflowRuntime from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as PluginHost from "./PluginHost.ts";

const StartArgs = Schema.Struct({
  /** The workflow's name in the plugin's own file; the engine runs it as `<pluginId>/<name>`. */
  name: Schema.NonEmptyString,
  input: Schema.optional(Schema.Unknown),
  /** The thread that lists the run. */
  threadId: Schema.optionalKey(Schema.String),
  /** A second start with the same key is the same run. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
const SignalArgs = Schema.Struct({
  runId: Schema.optionalKey(Schema.String),
  wait: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.NonEmptyString),
  channel: Schema.optionalKey(Schema.String),
  value: Schema.optional(Schema.Json),
  /** A second signal with the same id is the same signal. */
  id: Schema.optionalKey(Schema.NonEmptyString),
});
const decodeStartArgs = Schema.decodeUnknownEffect(StartArgs);
const decodeSignalArgs = Schema.decodeUnknownEffect(SignalArgs);

/**
 * The workflow files of plugins that are on: kept, enabled, loadable, and not a draft. `revision`
 * changes when any file of the plugin does, which is how an edited workflow file is noticed.
 */
const workflowFilesOf = (path: Path.Path, plugins: ReadonlyArray<PluginInfo>) =>
  plugins.flatMap((plugin) =>
    plugin.draftThreadId !== undefined ||
    plugin.disabled === true ||
    plugin.safeMode === true ||
    plugin.manifest === undefined ||
    plugin.folder === undefined
      ? []
      : (plugin.manifest.workflows ?? []).map((entry) => ({
          pluginId: plugin.id,
          file: path.join(plugin.folder as string, entry),
          revision: plugin.revision,
        })),
  );

/**
 * Lets plugin server code start the workflows its plugin ships and signal their runs, through
 * `api.workflows`, and hands the engine the workflow files of plugins that are on.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* PluginHost.PluginHost;
    const files = yield* WorkflowRuntime.PluginWorkflowFiles;
    const workflows = yield* Workflows.Workflows;
    const path = yield* Path.Path;

    yield* host.changes.pipe(
      Stream.map((plugins) => workflowFilesOf(path, plugins)),
      Stream.changesWith(
        (a, b) =>
          a.length === b.length &&
          a.every(
            (file, i) =>
              file.pluginId === b[i]?.pluginId &&
              file.file === b[i]?.file &&
              file.revision === b[i]?.revision,
          ),
      ),
      Stream.runForEach((found) =>
        files.set(found.map(({ pluginId, file }) => ({ pluginId, file }))),
      ),
      Effect.forkScoped,
    );

    const failure = (error: { readonly message?: string }) => error.message ?? String(error);

    yield* host.provideApi("workflows", (op, args, _manifest, pluginId) =>
      Effect.gen(function* () {
        // A draft's workflows are not loaded, so nothing it starts could run.
        if (pluginId.includes("@")) {
          return yield* Effect.fail(
            "workflows: keep the plugin first; a draft's workflows do not run",
          );
        }
        if (op === "start") {
          const input = yield* decodeStartArgs(args).pipe(
            Effect.mapError((error) => `workflows.start: ${error.message}`),
          );
          return yield* workflows
            .start(`${pluginId}/${input.name}`, input.input ?? {}, {
              idempotencyKey: input.idempotencyKey ?? SecureRandom.uuidV4Unsafe(),
              ...(input.threadId === undefined ? {} : { thread: input.threadId }),
            })
            .pipe(Effect.mapError(failure));
        }
        if (op === "signal") {
          const input = yield* decodeSignalArgs(args).pipe(
            Effect.mapError((error) => `workflows.signal: ${error.message}`),
          );
          const value = input.value ?? null;
          const id = input.id ?? SecureRandom.uuidV4Unsafe();
          if (input.runId !== undefined && input.wait !== undefined) {
            // Only the plugin's own runs; any other run is not its to wake.
            const run = yield* workflows.get(input.runId).pipe(Effect.mapError(failure));
            if (!run.run.workflow.startsWith(`${pluginId}/`)) {
              return yield* Effect.fail("workflows.signal: that run is not one of this plugin's");
            }
            return yield* workflows
              .signal({ runId: input.runId, wait: input.wait }, value, { id })
              .pipe(Effect.mapError(failure));
          }
          if (input.name !== undefined && input.channel !== undefined) {
            return yield* workflows
              .signal({ workflow: `${pluginId}/${input.name}`, channel: input.channel }, value, {
                id,
              })
              .pipe(Effect.mapError(failure));
          }
          return yield* Effect.fail(
            "workflows.signal: pass { runId, wait } or { name, channel }, with value",
          );
        }
        return yield* Effect.fail(`Unknown plugin API "workflows.${op}"`);
      }),
    );
  }),
);
