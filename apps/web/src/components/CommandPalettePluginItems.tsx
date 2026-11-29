import { useAtomValue } from "@effect/atom-react";
import { PuzzleIcon } from "lucide-react";

import { runPluginPaletteAction } from "../shortcuts/pluginPaletteCommands";
import { primaryPluginPaletteActionsAtom } from "../state/plugins";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";

export function useCommandPalettePluginItems(): ReadonlyArray<CommandPaletteActionItem> {
  const actions = useAtomValue(primaryPluginPaletteActionsAtom);
  return Array.from(actions, ([command, action]) => ({
    kind: "action",
    value: command,
    title: action.title,
    description: action.pluginName,
    searchTerms: [action.title, action.pluginName, command],
    icon: <PuzzleIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: command,
    run: () => runPluginPaletteAction(command),
  }));
}
