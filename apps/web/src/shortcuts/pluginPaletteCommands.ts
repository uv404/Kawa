import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { KeybindingCommand } from "@t3tools/contracts";
import { msg } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { pluginEnvironment, primaryPluginPaletteActionsAtom } from "../state/plugins";
import { type CommandScopeOptions, registerCommands } from "./dispatcher";

export async function runPluginPaletteAction(command: KeybindingCommand): Promise<void> {
  const action = appAtomRegistry.get(primaryPluginPaletteActionsAtom).get(command);
  if (!action) return;
  const result = await runAtomCommand(
    appAtomRegistry,
    pluginEnvironment.call,
    {
      environmentId: action.environmentId,
      input: {
        pluginId: action.pluginId,
        method: action.actionId,
        actionRevision: action.revision,
      },
    },
    { reportFailure: false },
  );
  if (result._tag === "Success") {
    toastManager.add({ type: "success", title: action.title });
  } else if (!isAtomCommandInterrupted(result)) {
    toastManager.add({
      type: "error",
      title: m(msg("Unable to run command")),
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        m(msg("An unexpected error occurred.")),
    });
  }
}

export function installPluginPaletteCommands(options: CommandScopeOptions): () => void {
  let unregister: (() => void) | undefined;
  const unsubscribe = appAtomRegistry.subscribe(
    primaryPluginPaletteActionsAtom,
    (actions) => {
      unregister?.();
      unregister =
        actions.size === 0
          ? undefined
          : registerCommands(
              Object.fromEntries(
                Array.from(actions.keys(), (command) => [
                  command,
                  (event: KeyboardEvent) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!event.repeat) void runPluginPaletteAction(command);
                  },
                ]),
              ),
              options,
            );
    },
    { immediate: true },
  );
  return () => {
    unsubscribe();
    unregister?.();
  };
}
