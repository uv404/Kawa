import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  parseDraftPluginKey,
  type PluginViewPlacement,
  pluginViewPlacements,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { PinIcon } from "lucide-react";

import { requestConfirmDialog } from "../../confirmDialog";
import { pluginEnvironment, usePlugins } from "../../state/plugins";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuTrigger,
} from "../ui/menu";

/**
 * Pins a view shown in chat to the other placements it allows, or unpins it. Pinning a draft keeps
 * it first. Unpinning here is the same switch as in Settings > Plugins, and keeps the plugin.
 */
export function PluginPinMenu(props: {
  readonly environmentId: EnvironmentId;
  readonly pluginId: string;
  readonly viewId: string;
  /** The view's chat input, saved with the pin so the view shows the same thing there. */
  readonly input?: unknown;
}) {
  const gt = useGT();
  const plugins = usePlugins(props.environmentId);
  const plugin = plugins.find((entry) => entry.id === props.pluginId);
  const view = plugin?.manifest?.views?.find((entry) => entry.id === props.viewId);
  const canPin = useAtomValue(
    pluginEnvironment.setViewPlacements.permissionAtom(props.environmentId),
  );
  const setViewPlacements = useAtomCommand(pluginEnvironment.setViewPlacements, {
    label: "pin plugin view",
  });
  const keepDraft = useAtomCommand(pluginEnvironment.keepDraft, { label: "keep draft plugin" });
  const targets = view?.placements.filter((placement) => placement !== "chat") ?? [];
  if (!plugin || !view || !canPin || targets.length === 0) return null;

  const shown = pluginViewPlacements(plugin, view);
  const labels: Record<PluginViewPlacement, string> = {
    chat: gt("Chat", { $context: "plugin view placement" }),
    "side-panel": gt("Side panel", { $context: "plugin view placement" }),
    page: gt("Page", { $context: "plugin view placement" }),
    "home-widget": gt("Home", { $context: "plugin view placement, the new-thread screen" }),
    "status-item": gt("Status", { $context: "plugin view placement, above the sidebar footer" }),
  };

  const toggle = async (placement: PluginViewPlacement, pinned: boolean) => {
    let pluginId = plugin.id;
    // A draft has to be kept before it can show anywhere outside its thread.
    const draft = plugin.draftThreadId === undefined ? undefined : parseDraftPluginKey(plugin.id);
    if (draft !== undefined) {
      const kept = plugins.find((entry) => entry.id === draft.pluginId);
      if (kept !== undefined) {
        const message = gt("Replace the kept {name} with this draft? Its data stays.", {
          name: kept.manifest?.name ?? kept.id,
        });
        const confirmed =
          (await requestConfirmDialog(message, { variant: "destructive" })) ??
          window.confirm(message);
        if (!confirmed) return;
      }
      const result = await keepDraft({
        environmentId: props.environmentId,
        input: { pluginId: plugin.id, overwrite: kept !== undefined },
      });
      if (!AsyncResult.isSuccess(result)) return;
      pluginId = draft.pluginId;
    }
    const next = view.placements.filter((candidate) =>
      candidate === placement ? pinned : shown.includes(candidate),
    );
    const [first, ...rest] = next;
    if (first === undefined) return;
    // shortcut: a side-panel pin makes the view available in the panel's add menu rather than
    // opening a tab; open it here once ChatView no longer loops with a plugin tab open.
    await setViewPlacements({
      environmentId: props.environmentId,
      input: {
        pluginId,
        viewId: view.id,
        placements: [first, ...rest],
        ...(pinned && props.input !== undefined ? { input: props.input } : {}),
      },
    });
  };

  return (
    <Menu>
      <MenuTrigger
        render={<Button size="xs" variant="ghost" />}
        aria-label={gt("Pin {name}", { name: view.title })}
      >
        <PinIcon className="size-3.5" aria-hidden />
        {gt("Pin", { $context: "pin a plugin view to a place in the app" })}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{gt("Also show this view in")}</MenuGroupLabel>
          {targets.map((placement) => (
            <MenuCheckboxItem
              key={placement}
              checked={shown.includes(placement)}
              // At least one placement stays; turning off the last is refused by the server too.
              disabled={shown.includes(placement) && shown.length === 1}
              onCheckedChange={(pinned) => void toggle(placement, pinned)}
            >
              {labels[placement]}
            </MenuCheckboxItem>
          ))}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
