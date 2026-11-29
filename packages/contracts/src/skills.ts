import * as Schema from "effect/Schema";

import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const SkillScope = Schema.Literals(["user", "project"]);
const selection = { projectId: Schema.optionalKey(ProjectId) };
const skillKey = { scope: SkillScope, name: TrimmedNonEmptyString };

export const SkillListInput = Schema.Struct(selection);
export type SkillListInput = typeof SkillListInput.Type;

export const SkillEntry = Schema.Struct({
  ...skillKey,
  description: Schema.optionalKey(Schema.String),
  path: Schema.String,
  approxTokens: Schema.Int,
  enabled: Schema.Boolean,
  editable: Schema.Boolean,
  canToggle: Schema.Boolean,
});
export type SkillEntry = typeof SkillEntry.Type;

export const SkillList = Schema.Array(SkillEntry);

export const SkillReadInput = Schema.Struct({ ...selection, ...skillKey });
export type SkillReadInput = typeof SkillReadInput.Type;

export const SkillDocument = Schema.Struct({
  contents: Schema.String,
  revision: Schema.String,
});
export type SkillDocument = typeof SkillDocument.Type;

export const SKILL_MAX_BYTES = 1_048_576;

export const SkillSaveInput = Schema.Struct({
  ...selection,
  ...skillKey,
  revision: Schema.String,
  contents: Schema.String.check(Schema.isMaxLength(SKILL_MAX_BYTES)),
});
export type SkillSaveInput = typeof SkillSaveInput.Type;

export const SkillSetEnabledInput = Schema.Struct({
  ...selection,
  ...skillKey,
  enabled: Schema.Boolean,
});
export type SkillSetEnabledInput = typeof SkillSetEnabledInput.Type;

export class SkillSettingsError extends Schema.TaggedError<SkillSettingsError>()(
  "SkillSettingsError",
  {
    reason: Schema.Literals([
      "project_not_found",
      "skill_not_found",
      "unsafe_path",
      "read_only",
      "invalid_file",
      "invalid_settings",
      "conflict",
      "read_failed",
      "write_failed",
    ]),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "project_not_found":
        return "That project no longer exists.";
      case "skill_not_found":
        return "That skill is no longer available.";
      case "unsafe_path":
        return "The skill path could not be verified.";
      case "read_only":
        return "This skill is read-only.";
      case "invalid_file":
        return "The skill file must be UTF-8 text and smaller than 1 MB.";
      case "invalid_settings":
        return "Claude Code’s settings file is invalid. Fix it before changing skill visibility.";
      case "conflict":
        return "This file changed on disk. Reopen the skill to load the latest version.";
      case "read_failed":
        return "Could not read Claude Code’s skills.";
      case "write_failed":
        return "Could not save the change to disk.";
    }
  }
}
