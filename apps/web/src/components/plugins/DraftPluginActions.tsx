import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, parseDraftPluginKey, type PluginInfo } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { pluginEnvironment, usePlugins } from "../../state/plugins";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";

/** Keep or Discard for a draft plugin, wherever the draft shows: its views and Settings > Plugins. */
export function DraftPluginActions(props: {
  readonly environmentId: EnvironmentId;
  readonly draft: PluginInfo;
}) {
  const gt = useGT();
  const plugins = usePlugins(props.environmentId);
  const canManage = useAtomValue(pluginEnvironment.keepDraft.permissionAtom(props.environmentId));
  const keep = useAtomCommand(pluginEnvironment.keepDraft, { label: "keep draft plugin" });
  const discard = useAtomCommand(pluginEnvironment.discardDraft, {
    label: "discard draft plugin",
  });
  const [busy, setBusy] = useState(false);
  if (!canManage) return null;

  const keptId = parseDraftPluginKey(props.draft.id)?.pluginId ?? props.draft.id;
  const kept = plugins.find((plugin) => plugin.id === keptId);
  const name = props.draft.manifest?.name ?? keptId;
  const confirm = async (message: string) =>
    (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  const keepDraft = async () => {
    if (
      kept !== undefined &&
      !(await confirm(
        gt("Replace the kept {name} with this draft? Its data stays.", {
          name: kept.manifest?.name ?? kept.id,
        }),
      ))
    ) {
      return;
    }
    await run(() =>
      keep({
        environmentId: props.environmentId,
        input: { pluginId: props.draft.id, overwrite: kept !== undefined },
      }),
    );
  };
  const discardDraft = async () => {
    if (!(await confirm(gt("Discard the draft {name}? Its files are deleted.", { name })))) return;
    await run(() =>
      discard({ environmentId: props.environmentId, input: { pluginId: props.draft.id } }),
    );
  };
  return (
    <span className="flex items-center gap-2">
      <Button size="xs" variant="ghost" disabled={busy} onClick={() => void discardDraft()}>
        {gt("Discard", { $context: "draft plugin" })}
      </Button>
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void keepDraft()}>
        {gt("Keep", { $context: "draft plugin" })}
      </Button>
    </span>
  );
}
