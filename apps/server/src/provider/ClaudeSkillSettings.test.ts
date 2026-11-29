import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { IsoDateTime, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";

import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ClaudeSkillSettings from "./ClaudeSkillSettings.ts";

const projectId = ProjectId.make("project-1");
const userSkill = { scope: "user", name: "review" } as const;
const projectSkill = { scope: "project", name: "validate", projectId } as const;
const skillText = (description: string) => `---\ndescription: ${description}\n---\nInstructions.\n`;

const setup = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-skills-" });
  const home = path.join(root, "claude");
  const project = path.join(root, "project");
  const userFile = path.join(home, "skills", "review", "SKILL.md");
  const projectFile = path.join(project, ".claude", "skills", "validate", "SKILL.md");
  const userSettingsFile = path.join(home, "settings.json");
  const localSettingsFile = path.join(project, ".claude", "settings.local.json");
  const plugin = path.join(root, "demo-plugin");
  const pluginFile = path.join(plugin, "skills", "plugin-check", "SKILL.md");
  for (const [file, contents] of [
    [userFile, skillText("Review changes")],
    [projectFile, skillText("Validate changes")],
    [pluginFile, skillText("Check this plugin")],
    [path.join(plugin, ".claude-plugin", "plugin.json"), '{"name":"demo"}'],
  ] as const) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, contents);
  }

  const layer = ClaudeSkillSettings.layer.pipe(
    Layer.provide(
      Layer.mock(ProjectService.ProjectService)({
        getShell: (id) =>
          id === projectId
            ? Effect.succeedSome({
                id,
                title: "Skill fixtures",
                workspaceRoot: project,
                defaultModelSelection: null,
                scripts: [],
                createdAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
                updatedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
              })
            : Effect.succeedNone,
      }),
    ),
    Layer.provide(
      ServerSettings.layerTest({
        providerInstances: {
          [ProviderInstanceId.make("claudeAgent")]: {
            driver: "claudeAgent",
            config: { homePath: home, launchArgs: `--plugin-dir "${plugin}"` },
          },
        },
      } as Parameters<typeof ServerSettings.layerTest>[0]),
    ),
    Layer.provide(Layer.succeed(HostProcess.Platform, "win32")),
  );
  const service = yield* ClaudeSkillSettings.ClaudeSkillSettings.pipe(Effect.provide(layer));
  return { service, fs, path, project, userFile, projectFile, userSettingsFile, localSettingsFile };
});

it.layer(NodeServices.layer)("Claude skill settings", (it) => {
  it.effect("lists the active skills by scope and estimates the listing cost", () =>
    Effect.gen(function* () {
      const { service, fs, localSettingsFile } = yield* setup();
      yield* fs.writeFileString(localSettingsFile, '{"skillOverrides":{"review":"name-only"}}');
      const skills = yield* service.list({ projectId });
      assert.deepEqual(
        skills.map(({ name, scope, description, approxTokens, canToggle }) => ({
          name,
          scope,
          description,
          approxTokens,
          canToggle,
        })),
        [
          {
            name: "demo:plugin-check",
            scope: "user",
            description: "Check this plugin",
            approxTokens: 9,
            canToggle: false,
          },
          {
            name: "review",
            scope: "user",
            description: "Review changes",
            approxTokens: 2,
            canToggle: true,
          },
          {
            name: "validate",
            scope: "project",
            description: "Validate changes",
            approxTokens: 6,
            canToggle: true,
          },
        ],
      );
      assert.isFalse((yield* service.list({})).some(({ scope }) => scope === "project"));
    }),
  );

  it.effect("saves the selected project file and refuses to overwrite an external edit", () =>
    Effect.gen(function* () {
      const { service, fs, projectFile, userFile } = yield* setup();
      const document = yield* service.read(projectSkill);
      const contents = skillText("Run project checks");
      yield* service.save({ ...projectSkill, revision: document.revision, contents });
      assert.equal(yield* fs.readFileString(projectFile), contents);
      assert.equal(yield* fs.readFileString(userFile), skillText("Review changes"));
      assert.equal(
        (yield* service.list({ projectId })).find(({ name }) => name === "validate")?.description,
        "Run project checks",
      );

      const externalEdit = skillText("Edited outside T3");
      yield* fs.writeFileString(projectFile, externalEdit);
      const result = yield* service
        .save({ ...projectSkill, revision: document.revision, contents })
        .pipe(Effect.result);
      assert.isTrue(Result.isFailure(result) && result.failure.reason === "conflict");
      assert.equal(yield* fs.readFileString(projectFile), externalEdit);
    }),
  );

  it.effect("updates project and user overrides independently and preserves other settings", () =>
    Effect.gen(function* () {
      const { service, fs, userSettingsFile, localSettingsFile } = yield* setup();
      yield* fs.writeFileString(
        localSettingsFile,
        '{"skillOverrides":{"other":"name-only"},"model":"sonnet"}',
      );
      yield* Effect.all(
        [
          service.setEnabled({ ...projectSkill, enabled: false }),
          service.setEnabled({ ...userSkill, projectId, enabled: false }),
        ],
        { concurrency: 2 },
      );
      assert.deepEqual(JSON.parse(yield* fs.readFileString(localSettingsFile)), {
        skillOverrides: { other: "name-only", validate: "off", review: "off" },
        model: "sonnet",
      });
      assert.isFalse(yield* fs.exists(userSettingsFile));
      assert.isFalse(
        (yield* service.list({ projectId })).find(({ name }) => name === "validate")?.enabled,
      );
      assert.isTrue((yield* service.list({})).find(({ name }) => name === "review")?.enabled);
      yield* service.setEnabled({ ...projectSkill, enabled: true });
      assert.isTrue(
        (yield* service.list({ projectId })).find(({ name }) => name === "validate")?.enabled,
      );

      yield* service.setEnabled({ ...userSkill, enabled: false });
      assert.deepEqual(JSON.parse(yield* fs.readFileString(userSettingsFile)), {
        skillOverrides: { review: "off" },
      });
    }),
  );

  it.effect("refuses traversal, symlinked skill and settings files, and plugin mutations", () =>
    Effect.gen(function* () {
      const { service, fs, path, project, userFile, projectFile, localSettingsFile } =
        yield* setup();
      const document = yield* service.read(projectSkill);
      const externalFile = path.join(project, "unrelated.md");
      yield* fs.writeFileString(externalFile, document.contents);
      yield* fs.remove(projectFile);
      yield* fs.symlink(externalFile, projectFile);
      for (const input of [
        { ...projectSkill, name: "../validate" },
        projectSkill,
        { ...userSkill, name: "demo:plugin-check" },
      ]) {
        const read = yield* service.read(input).pipe(Effect.result);
        const save = yield* service
          .save({ ...input, revision: document.revision, contents: "new" })
          .pipe(Effect.result);
        const toggle = yield* service.setEnabled({ ...input, enabled: false }).pipe(Effect.result);
        assert.isTrue(Result.isFailure(read));
        assert.isTrue(Result.isFailure(save));
        assert.isTrue(Result.isFailure(toggle));
      }
      assert.equal(yield* fs.readFileString(externalFile), document.contents);

      yield* fs.symlink(userFile, localSettingsFile);
      const result = yield* service
        .setEnabled({ ...userSkill, projectId, enabled: false })
        .pipe(Effect.result);
      assert.isTrue(Result.isFailure(result) && result.failure.reason === "unsafe_path");
      assert.equal(yield* fs.readFileString(userFile), skillText("Review changes"));
    }),
  );

  it.effect("leaves malformed override settings untouched", () =>
    Effect.gen(function* () {
      const { service, fs, localSettingsFile } = yield* setup();
      const malformed = '{"skillOverrides":{"validate":false},"model":"sonnet"}';
      yield* fs.writeFileString(localSettingsFile, malformed);
      const result = yield* service
        .setEnabled({ ...projectSkill, enabled: false })
        .pipe(Effect.result);
      assert.isTrue(Result.isFailure(result) && result.failure.reason === "invalid_settings");
      assert.equal(yield* fs.readFileString(localSettingsFile), malformed);
    }),
  );
});
