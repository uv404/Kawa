// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest identifies an editor revision.
import * as NodeCrypto from "node:crypto";

import {
  ClaudeSettings,
  ProviderDriverKind,
  SKILL_MAX_BYTES,
  SkillSettingsError,
  defaultInstanceIdForDriver,
  type SkillDocument,
  type SkillEntry,
  type SkillListInput,
  type SkillReadInput,
  type SkillSaveInput,
  type SkillSetEnabledInput,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { fromJsonStringPretty, fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ProjectService from "../project/ProjectService.ts";
import * as Settings from "../serverSettings.ts";
import { mergeClaudeProcessEnvironment } from "./Drivers/ClaudeHome.ts";
import {
  discoverClaudeSkillEntries,
  resolveClaudeConfigDirPath,
  SkillOverrideValue,
} from "./Drivers/ClaudeSkills.ts";

export class ClaudeSkillSettings extends Context.Service<
  ClaudeSkillSettings,
  {
    readonly list: (
      input: SkillListInput,
    ) => Effect.Effect<ReadonlyArray<SkillEntry>, SkillSettingsError>;
    readonly read: (input: SkillReadInput) => Effect.Effect<SkillDocument, SkillSettingsError>;
    readonly save: (input: SkillSaveInput) => Effect.Effect<void, SkillSettingsError>;
    readonly setEnabled: (input: SkillSetEnabledInput) => Effect.Effect<void, SkillSettingsError>;
  }
>()("t3/provider/ClaudeSkillSettings") {}

const claudeInstanceId = defaultInstanceIdForDriver(ProviderDriverKind.make("claudeAgent"));
const decodeClaude = Schema.decodeUnknownEffect(ClaudeSettings);
const decodeSettings = Schema.decodeUnknownEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeOverrides = Schema.decodeUnknownEffect(
  Schema.Record(Schema.String, SkillOverrideValue),
);
const encodeSettings = Schema.encodeUnknownEffect(fromJsonStringPretty(Schema.Unknown));
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const revisionOf = (filePath: string, contents: string) =>
  NodeCrypto.createHash("sha256").update(filePath).update("\0").update(contents).digest("hex");

const readFailed = (cause: unknown) => new SkillSettingsError({ reason: "read_failed", cause });
const writeFailed = (cause: unknown) => new SkillSettingsError({ reason: "write_failed", cause });
const invalidSettings = (cause: unknown) =>
  new SkillSettingsError({ reason: "invalid_settings", cause });

/** The Claude home the server's own Claude runs with: its instance's home path or env, else `~/.claude`. */
export const resolveClaudeUserConfigDir = Effect.fn("resolveClaudeUserConfigDir")(function* () {
  const settings = yield* Settings.ServerSettingsService;
  const instance = (yield* settings.getSettings.pipe(Effect.mapError(readFailed)))
    .providerInstances[claudeInstanceId];
  const config = yield* decodeClaude(instance?.config ?? {}).pipe(Effect.mapError(readFailed));
  const env = yield* mergeClaudeProcessEnvironment(config, instance?.environment, process.env);
  return { config, env, configRoot: yield* resolveClaudeConfigDirPath(config, env) };
});

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* Settings.ServerSettingsService;
  const projects = yield* ProjectService.ProjectService;
  const writeLock = yield* Semaphore.make(1);
  const disk = Context.make(FileSystem.FileSystem, fs).pipe(Context.add(Path.Path, path));

  const resolve = Effect.fn("ClaudeSkillSettings.resolve")(function* ({
    projectId,
  }: SkillListInput) {
    const { config, env } = yield* resolveClaudeUserConfigDir().pipe(
      Effect.provideService(Settings.ServerSettingsService, settings),
    );
    let projectRoot: string | undefined;
    if (projectId !== undefined) {
      const project = yield* projects.getShell(projectId).pipe(Effect.mapError(readFailed));
      if (Option.isNone(project)) {
        return yield* new SkillSettingsError({ reason: "project_not_found" });
      }
      projectRoot = project.value.workspaceRoot;
    }
    const configRoot = yield* resolveClaudeConfigDirPath(config, env, projectRoot);
    const entries = yield* discoverClaudeSkillEntries(config, projectRoot, env);
    return { configRoot, projectRoot, entries };
  }, Effect.provide(disk));

  // The configured root is the trust boundary. Refuse links or special files below it.
  const checkedFile = Effect.fn("ClaudeSkillSettings.checkedFile")(function* (
    root: string,
    directories: ReadonlyArray<string>,
    filename: string,
    allowMissing = false,
  ) {
    const unsafe = () => new SkillSettingsError({ reason: "unsafe_path" });
    let target = yield* fs.realPath(root).pipe(Effect.mapError(unsafe));
    for (const [index, segment] of [...directories, filename].entries()) {
      if (
        !segment ||
        segment === "." ||
        segment === ".." ||
        path.basename(segment) !== segment ||
        (path.sep === "\\" && segment.includes(":"))
      ) {
        return yield* unsafe();
      }
      target = path.join(target, segment);
      const expectedType = index === directories.length ? "File" : "Directory";
      const info = yield* fs.lstat(target).pipe(
        Effect.asSome,
        Effect.catchIf(
          (error) => allowMissing && error.reason._tag === "NotFound",
          () => Effect.succeedNone,
        ),
        Effect.mapError(unsafe),
      );
      if (Option.isSome(info) && info.value.type !== expectedType) return yield* unsafe();
    }
    return target;
  });

  const fileFor = Effect.fn("ClaudeSkillSettings.fileFor")(function* (
    roots: { configRoot: string; projectRoot: string | undefined },
    scope: SkillEntry["scope"],
    directory: string | undefined,
  ) {
    const root = scope === "user" ? roots.configRoot : roots.projectRoot;
    if (directory === undefined || root === undefined) {
      return yield* new SkillSettingsError({ reason: "read_only" });
    }
    return yield* checkedFile(
      root,
      scope === "user" ? ["skills", directory] : [".claude", "skills", directory],
      "SKILL.md",
    );
  });

  const readText = Effect.fn("ClaudeSkillSettings.readText")(function* (
    filePath: string,
    allowMissing = false,
  ) {
    const info = yield* fs.lstat(filePath).pipe(
      Effect.asSome,
      Effect.catchIf(
        (error) => allowMissing && error.reason._tag === "NotFound",
        () => Effect.succeedNone,
      ),
      Effect.mapError(readFailed),
    );
    if (Option.isNone(info)) return undefined;
    if (info.value.type !== "File" || info.value.size > SKILL_MAX_BYTES) {
      return yield* new SkillSettingsError({ reason: "invalid_file" });
    }
    const bytes = yield* fs.readFile(filePath).pipe(Effect.mapError(readFailed));
    if (bytes.byteLength > SKILL_MAX_BYTES || bytes.includes(0)) {
      return yield* new SkillSettingsError({ reason: "invalid_file" });
    }
    return yield* Effect.try({
      try: () => utf8.decode(bytes),
      catch: (cause) => new SkillSettingsError({ reason: "invalid_file", cause }),
    });
  });

  const list = Effect.fn("ClaudeSkillSettings.list")(function* (input: SkillListInput) {
    const context = yield* resolve(input);
    return yield* Effect.forEach(
      context.entries,
      ({ skill, nativeDirectory, override }) =>
        fileFor(context, skill.scope, nativeDirectory).pipe(
          Effect.isSuccess,
          Effect.map((editable): SkillEntry => ({
            name: skill.name,
            scope: skill.scope,
            path: skill.path,
            enabled: skill.enabled,
            ...(skill.description === undefined ? {} : { description: skill.description }),
            approxTokens:
              skill.enabled && !skill.userInvocationOnly
                ? Math.ceil(
                    (skill.name.length +
                      (override?.nameOnly ? 0 : (skill.description?.length ?? 0))) /
                      4,
                  )
                : 0,
            editable,
            canToggle: editable && !override?.managed,
          })),
        ),
      { concurrency: 8 },
    );
  });

  const resolveSkill = Effect.fn("ClaudeSkillSettings.resolveSkill")(function* (
    input: SkillReadInput,
  ) {
    const context = yield* resolve(input);
    const entry = context.entries.find(
      ({ skill }) => skill.name === input.name && skill.scope === input.scope,
    );
    if (entry === undefined) return yield* new SkillSettingsError({ reason: "skill_not_found" });
    const filePath = yield* fileFor(context, input.scope, entry.nativeDirectory);
    return { ...context, entry, filePath };
  });

  const read = Effect.fn("ClaudeSkillSettings.read")(function* (input: SkillReadInput) {
    const { filePath } = yield* resolveSkill(input);
    const contents = yield* readText(filePath);
    if (contents === undefined) return yield* new SkillSettingsError({ reason: "skill_not_found" });
    return { contents, revision: revisionOf(filePath, contents) };
  });

  const save = Effect.fn("ClaudeSkillSettings.save")(function* (input: SkillSaveInput) {
    const { filePath } = yield* resolveSkill(input);
    const contents = yield* readText(filePath);
    if (contents === undefined || revisionOf(filePath, contents) !== input.revision) {
      return yield* new SkillSettingsError({ reason: "conflict" });
    }
    if (Buffer.byteLength(input.contents) > SKILL_MAX_BYTES || input.contents.includes("\0")) {
      return yield* new SkillSettingsError({ reason: "invalid_file" });
    }
    yield* writeFileStringAtomically({
      filePath,
      contents: input.contents,
      followSymlinks: false,
    }).pipe(Effect.provide(disk), Effect.mapError(writeFailed));
  }, writeLock.withPermits(1));

  const setEnabled = Effect.fn("ClaudeSkillSettings.setEnabled")(function* (
    input: SkillSetEnabledInput,
  ) {
    const { configRoot, projectRoot, entry } = yield* resolveSkill(input);
    if (entry.override?.managed) return yield* new SkillSettingsError({ reason: "read_only" });
    if (entry.skill.enabled === input.enabled) return;
    const filePath = yield* checkedFile(
      projectRoot ?? configRoot,
      projectRoot === undefined ? [] : [".claude"],
      projectRoot === undefined ? "settings.json" : "settings.local.json",
      true,
    );
    const text = yield* readText(filePath, true);
    const settingsDoc =
      text === undefined ? {} : yield* decodeSettings(text).pipe(Effect.mapError(invalidSettings));
    const overrides =
      settingsDoc.skillOverrides === undefined
        ? {}
        : yield* decodeOverrides(settingsDoc.skillOverrides).pipe(Effect.mapError(invalidSettings));
    const contents = yield* encodeSettings({
      ...settingsDoc,
      skillOverrides: { ...overrides, [entry.skill.name]: input.enabled ? "on" : "off" },
    }).pipe(Effect.mapError(writeFailed));
    yield* writeFileStringAtomically({
      filePath,
      contents: `${contents}\n`,
      followSymlinks: false,
    }).pipe(Effect.provide(disk), Effect.mapError(writeFailed));
    const current = yield* resolve(input);
    if (
      current.entries.find(({ skill }) => skill.path === entry.skill.path)?.skill.enabled !==
      input.enabled
    ) {
      return yield* new SkillSettingsError({ reason: "write_failed" });
    }
  }, writeLock.withPermits(1));

  return ClaudeSkillSettings.of({ list, read, save, setEnabled });
});

export const layer = Layer.effect(ClaudeSkillSettings, make);
