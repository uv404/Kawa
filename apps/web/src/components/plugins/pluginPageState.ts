import { useAtomValue } from "@effect/atom-react";
import {
  buildProjectGroups,
  isPickableProjectMember,
  resolveScratchProjectScopeKey,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { useMatch } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";

import type { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { useClientSettings } from "~/hooks/useSettings";
import { useProjects } from "~/state/entities";
import { pluginEnvironment } from "~/state/plugins";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { useEnvironmentShellHasSnapshot } from "~/state/shell";
import { useUiStateStore } from "~/uiStateStore";

const primaryPluginCatalogAtom = Atom.make((get) => {
  // Plugin bundles are served from the primary environment's HTTP origin.
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const result = get(pluginEnvironment.list({ environmentId, input: {} }));
  const plugins = AsyncResult.getOrElse(result, () => (AsyncResult.isFailure(result) ? [] : null));
  return {
    environmentId,
    // Pages are not tied to a thread, so drafts never show there.
    plugins:
      plugins === null ? null : plugins.filter((plugin) => plugin.draftThreadId === undefined),
  };
});

type PluginPageProjectContext = Pick<
  ReturnType<typeof useHandleNewThread>,
  "activeThread" | "activeDraftThread" | "defaultProjectRef"
>;

export function usePluginPageCatalog(context: PluginPageProjectContext) {
  const catalog = useAtomValue(primaryPluginCatalogAtom);
  const linkedProjectId = useMatch({
    from: "/_chat/plugins/$pluginId/$viewId",
    shouldThrow: false,
    select: (match) => match.search.projectId,
  });
  const hasProjectSnapshot = useEnvironmentShellHasSnapshot(catalog?.environmentId ?? null);
  const selectedKey = useUiStateStore((state) =>
    state.sidebarProjectScopeKeys.length === 1 ? state.sidebarProjectScopeKeys[0] : undefined,
  );
  const projects = useProjects();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const thread = context.activeThread ?? context.activeDraftThread;
  if (catalog === null) return null;
  const scopeKey =
    !linkedProjectId && !thread && selectedKey
      ? resolveScratchProjectScopeKey(selectedKey, projects, settings)
      : null;
  const selectedProject =
    scopeKey !== null
      ? buildProjectGroups({
          projects: projects.filter(isPickableProjectMember),
          settings,
          groupScratchProjects: true,
          preferredEnvironmentId: catalog.environmentId,
        }).find(({ key }) => key === scopeKey)?.representative
      : undefined;
  const projectRef =
    thread ??
    (selectedProject
      ? { environmentId: selectedProject.environmentId, projectId: selectedProject.id }
      : context.defaultProjectRef);
  return {
    ...catalog,
    plugins:
      !linkedProjectId && !hasProjectSnapshot && catalog.plugins?.length ? null : catalog.plugins,
    projectId:
      linkedProjectId ??
      (projectRef && projectRef.environmentId === catalog.environmentId
        ? projectRef.projectId
        : null),
  };
}
