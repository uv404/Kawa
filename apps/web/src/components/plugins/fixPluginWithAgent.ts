import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, PluginInfo } from "@t3tools/contracts";
import { msg } from "gt-react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useScratchProject } from "~/hooks/useScratchProject";
import { m } from "~/i18n/messages";

import { toastManager } from "../ui/toast";

// Sent to the agent, so it stays English.
export const fixPluginPrompt = (plugin: Pick<PluginInfo, "id" | "folder" | "error" | "manifest">) =>
  [
    `The plugin "${plugin.manifest?.name ?? plugin.id}" (${plugin.id}) failed in Tonicode. Find the cause and fix it.`,
    ...(plugin.folder === undefined ? [] : [`Plugin folder: ${plugin.folder}`]),
    `Error:\n\`\`\`\n${(plugin.error ?? "unknown").slice(-6_000)}\n\`\`\``,
    `Saving a file reloads the plugin. Run plugin_check on "${plugin.id}" until it reports no problems.`,
  ].join("\n\n");

/** Opens a new thread on the plugin's machine with the error and folder filled in. */
export function useFixPluginWithAgent() {
  const { openScratchProject, scratchWorkspaceRootFor } = useScratchProject();
  const handleNewThread = useNewThreadHandler();
  return async (environmentId: EnvironmentId, plugin: PluginInfo) => {
    if (scratchWorkspaceRootFor(environmentId) === null) {
      toastManager.add({
        type: "error",
        title: m(msg("This machine cannot start threads without a project.")),
      });
      return;
    }
    const project = await openScratchProject(environmentId);
    if (project === null) return;
    await handleNewThread(scopeProjectRef(project.environmentId, project.id), {
      prompt: fixPluginPrompt(plugin),
    }).catch(() =>
      toastManager.add({ type: "error", title: m(msg("T3 Code could not open a new thread.")) }),
    );
  };
}
