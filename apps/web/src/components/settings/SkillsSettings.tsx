import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type ProjectId,
  type SkillDocument,
  type SkillEntry,
  type SkillReadInput,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { PencilIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironmentQuery } from "../../state/query";
import { skillEnvironment } from "../../state/skills";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

function useSkillErrorText() {
  const gt = useGT();
  return (error: unknown) => {
    switch (
      typeof error === "object" && error !== null && "reason" in error ? error.reason : null
    ) {
      case "project_not_found":
        return gt("That project no longer exists.");
      case "skill_not_found":
        return gt("That skill is no longer available.");
      case "unsafe_path":
      case "read_only":
        return gt("This skill is read-only.");
      case "invalid_file":
        return gt("The skill file must be UTF-8 text and at most 1 MB.");
      case "invalid_settings":
        return gt("Fix Claude Code’s settings file before changing skill visibility.");
      case "conflict":
        return gt("This file changed on disk. Reopen the skill to load the latest version.");
      default:
        return gt("The request failed.");
    }
  };
}

async function confirmSkillChange(message: string) {
  return (await requestConfirmDialog(message)) ?? window.confirm(message);
}

export function SkillsSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { environment, scope } = useSettingsScope();
  const environmentId =
    environment?.connection.phase === "connected" ? environment.environmentId : null;
  const projectId =
    scope.kind === "project" || scope.kind === "checkout"
      ? scope.members.find((member) => member.environmentId === environmentId)?.id
      : undefined;

  return (
    <SettingsPageContainer>
      {environmentId === null ? (
        <SettingsSection {...searchableSetting("skills")}>
          <SettingsRow title={gt("Connect an environment to manage its Claude Code skills.")} />
        </SettingsSection>
      ) : (
        <SkillsSection
          key={JSON.stringify([environmentId, projectId])}
          environmentId={environmentId}
          projectId={projectId}
        />
      )}
    </SettingsPageContainer>
  );
}

function SkillsSection({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const selection = projectId === undefined ? {} : { projectId };
  const query = useEnvironmentQuery(skillEnvironment.list({ environmentId, input: selection }));
  const canSave = useAtomValue(skillEnvironment.save.permissionAtom(environmentId));
  const canSetEnabled = useAtomValue(skillEnvironment.setEnabled.permissionAtom(environmentId));
  const read = useAtomCommand(skillEnvironment.read);
  const setEnabled = useAtomCommand(skillEnvironment.setEnabled);
  const errorText = useSkillErrorText();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ skill: SkillEntry; document: SkillDocument } | null>(null);

  const identify = (skill: SkillEntry): SkillReadInput => ({
    ...selection,
    name: skill.name,
    scope: skill.scope,
  });

  const openSkill = async (skill: SkillEntry) => {
    setBusy(true);
    setFailure(null);
    const result = await read({ environmentId, input: identify(skill) });
    if (result._tag === "Success") setEditor({ skill, document: result.value });
    else if (!isAtomCommandInterrupted(result)) {
      setFailure(errorText(squashAtomCommandFailure(result)));
    }
    setBusy(false);
  };

  const toggleSkill = async (skill: SkillEntry, enabled: boolean) => {
    setBusy(true);
    setFailure(null);
    const name = skill.name;
    const message =
      projectId === undefined
        ? enabled
          ? gt("Turn on {name} in your Claude Code user settings?", { name })
          : gt("Turn off {name} in your Claude Code user settings?", { name })
        : enabled
          ? gt("Turn on {name} for this project?", { name })
          : gt("Turn off {name} for this project?", { name });
    if (await confirmSkillChange(message)) {
      const result = await setEnabled({ environmentId, input: { ...identify(skill), enabled } });
      if (result._tag !== "Success" && !isAtomCommandInterrupted(result)) {
        setFailure(errorText(squashAtomCommandFailure(result)));
      }
    }
    setBusy(false);
  };

  const renderGroup = (scope: SkillEntry["scope"]) => {
    const skills = query.data?.filter((skill) => skill.scope === scope) ?? [];
    return skills.length === 0 ? (
      <SettingsRow title={gt("No skills found.")} />
    ) : (
      skills.map((skill) => (
        <SettingsRow
          key={skill.name}
          title={<span className="wrap-anywhere">{skill.name}</span>}
          description={skill.description}
          status={gt("About {count} context tokens", { count: skill.approxTokens })}
          control={
            <div className="flex items-center gap-3">
              {skill.editable && canSave ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  aria-label={gt("Edit {name}", { name: skill.name })}
                  onClick={() => void openSkill(skill)}
                >
                  <PencilIcon />
                  {gt("Edit")}
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">{gt("Read-only")}</span>
              )}
              <Switch
                checked={skill.enabled}
                disabled={busy || query.isPending || !canSetEnabled || !skill.canToggle}
                aria-label={gt("Enable {name}", { name: skill.name })}
                onCheckedChange={(enabled) => void toggleSkill(skill, enabled)}
              />
            </div>
          }
        />
      ))
    );
  };

  return (
    <>
      <SettingsSection
        {...searchableSetting("skills")}
        variant="plain"
        description={gt(
          "Skills discovered by the default Claude Code instance on this environment.",
        )}
        headerAction={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt("Refresh skills")}
            disabled={query.isPending || busy}
            onClick={query.refresh}
          >
            <RefreshCwIcon />
          </Button>
        }
      >
        {failure || query.error ? (
          <SettingsRow title={<span role="alert">{failure ?? errorText(query.failure)}</span>} />
        ) : null}
        {query.data === null && query.error === null ? (
          <SettingsRow title={gt("Loading skills…")} />
        ) : null}
      </SettingsSection>
      {query.data !== null ? (
        <>
          <SettingsSection title={gt("User")}>{renderGroup("user")}</SettingsSection>
          <SettingsSection title={gt("Project")}>
            {projectId === undefined ? (
              <SettingsRow title={gt("Select a project to view its skills.")} />
            ) : (
              renderGroup("project")
            )}
          </SettingsSection>
        </>
      ) : null}
      {editor ? (
        <SkillEditor
          environmentId={environmentId}
          input={identify(editor.skill)}
          skill={editor.skill}
          document={editor.document}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </>
  );
}

function SkillEditor({
  environmentId,
  input,
  skill,
  document,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly input: SkillReadInput;
  readonly skill: SkillEntry;
  readonly document: SkillDocument;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const save = useAtomCommand(skillEnvironment.save);
  const errorText = useSkillErrorText();
  const [contents, setContents] = useState(document.contents);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async () => {
    setSaving(true);
    setFailure(null);
    if (
      await confirmSkillChange(
        gt("Save changes to {name} on this environment?", { name: skill.name }),
      )
    ) {
      const result = await save({
        environmentId,
        input: { ...input, contents, revision: document.revision },
      });
      if (result._tag === "Success") {
        onClose();
        return;
      }
      if (!isAtomCommandInterrupted(result))
        setFailure(errorText(squashAtomCommandFailure(result)));
    }
    setSaving(false);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      disablePointerDismissal
    >
      <DialogPopup className="sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{gt("Edit {name}", { name: skill.name })}</DialogTitle>
          <DialogDescription className="wrap-anywhere">{skill.path}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Textarea
            aria-label={gt("Skill file contents")}
            rows={10}
            spellCheck={false}
            disabled={saving}
            value={contents}
            onChange={(event) => setContents(event.target.value)}
          />
          {failure ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {failure}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            {gt("Cancel")}
          </Button>
          <Button disabled={saving || contents === document.contents} onClick={() => void submit()}>
            {gt("Save changes")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
