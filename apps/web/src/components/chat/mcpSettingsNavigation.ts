import type { EnvironmentId, ProjectId } from "@t3tools/contracts";

import { getClientSettings } from "../../hooks/useSettings";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { readPrimaryEnvironmentId } from "../../state/environments";
import { readProjects } from "../../state/entities";
import type { SettingsScopeSearch } from "../settings/settingsScope";

/**
 * The settings scope that shows a thread's project on the MCP servers page: its project group,
 * on its environment. Read at call time so the composer subscribes to nothing for it.
 */
export function mcpSettingsScopeSearch(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
): SettingsScopeSearch {
  if (projectId === null) return {};
  const settings = getClientSettings();
  const group = buildSidebarProjectSnapshots({
    projects: readProjects(),
    settings: {
      sidebarProjectGroupingMode: settings.sidebarProjectGroupingMode,
      sidebarProjectGroupingOverrides: settings.sidebarProjectGroupingOverrides,
    },
    primaryEnvironmentId: readPrimaryEnvironmentId(),
    resolveEnvironmentLabel: () => null,
  }).find((candidate) =>
    candidate.memberProjects.some(
      (member) => member.environmentId === environmentId && member.id === projectId,
    ),
  );
  return group ? { project: group.projectKey, machine: environmentId } : {};
}
