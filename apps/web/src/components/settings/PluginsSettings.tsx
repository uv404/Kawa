import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isPluginEnabledForProject,
  parseDraftPluginKey,
  pluginViewPlacements,
  type EnvironmentId,
  type PluginInfo,
  type PluginViewPlacement,
  type ProjectId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { Fragment, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { DraftPluginActions } from "../plugins/DraftPluginActions";
import { useFixPluginWithAgent } from "../plugins/fixPluginWithAgent";
import { PluginSettingsSection } from "./PluginSettingsSection";
import { pluginCrashOfferAtom } from "../plugins/pluginCrashGuard";
import { PluginMarketplaceSection, PluginPublishButton } from "../plugins/PluginMarketplace";
import {
  PluginAddConnectorButton,
  PluginExportButton,
  PluginImportButtons,
} from "../plugins/PluginTransfer";
import { formatBytes } from "../../lib/formatBytes";
import { useProjects, useThreadShell } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentQuery } from "../../state/query";
import { pluginEnvironment } from "../../state/plugins";
import { useConnectors } from "../../state/connectors";
import {
  ConnectorConnectButton,
  ConnectorDisconnectButton,
  ConnectorStatusBadge,
  McpServerNeededButton,
  missingConnectors,
  useMissingMcpServers,
} from "../plugins/ConnectorConnect";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Skeleton } from "../ui/skeleton";
import { Switch } from "../ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";

export function PluginsSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { connectedEnvironments, environments, scope } = useSettingsScope();
  const environmentIds = connectedEnvironments.map((entry) => entry.environmentId);
  return (
    <SettingsPageContainer>
      <SettingsSection
        {...searchableSetting("plugins")}
        variant="plain"
        headerAction={
          environmentIds.length > 0 ? <PluginImportButtons environmentIds={environmentIds} /> : null
        }
      >
        {connectedEnvironments.length === 0 ? (
          <SettingsRow title={gt("Connect an environment to see its plugins.")} />
        ) : null}
        {environments
          .filter((entry) => entry.connection.phase !== "connected")
          .map((entry) => (
            <SettingsRow
              key={entry.environmentId}
              title={entry.label}
              description={gt("Not connected")}
            />
          ))}
      </SettingsSection>
      {connectedEnvironments.map((environment) => {
        const environmentId = environment.environmentId;
        const projectId =
          scope.kind === "project" || scope.kind === "checkout"
            ? scope.members.find((member) => member.environmentId === environmentId)?.id
            : undefined;
        return (
          <Fragment key={environmentId}>
            <PluginsSection
              environmentId={environmentId}
              projectId={projectId}
              label={settingsScopeEnvironmentLabel(environment, environments)}
            />
            <ConnectorsSection environmentId={environmentId} />
          </Fragment>
        );
      })}
    </SettingsPageContainer>
  );
}

function PluginsSection({
  environmentId,
  projectId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
  readonly label: string;
}) {
  const gt = useGT();
  const result = useAtomValue(pluginEnvironment.list({ environmentId, input: {} }));
  const all = AsyncResult.getOrElse(result, () => null);
  const plugins = all?.filter((plugin) => plugin.draftThreadId === undefined) ?? null;
  const drafts = all?.filter((plugin) => plugin.draftThreadId !== undefined) ?? [];
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  // Walks every plugin folder, so it runs when this page opens rather than on each reload.
  const diskUse = useEnvironmentQuery(pluginEnvironment.diskUse({ environmentId, input: {} }));
  const draftBytes =
    diskUse.data === null
      ? null
      : drafts.reduce((total, draft) => total + (diskUse.data?.[draft.id] ?? 0), 0);
  return (
    <>
      <SettingsSection
        title={label}
        description={gt("Saving a plugin's files reloads it here and in open views.")}
      >
        {plugins === null && AsyncResult.isFailure(result) ? (
          <SettingsRow title={gt("Could not load plugins")} />
        ) : plugins === null ? (
          <div className="grid gap-3 px-4 py-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : plugins.length === 0 ? (
          <SettingsRow
            title={gt("No plugins yet")}
            description={gt("Plugins the agent builds and you keep show up here.")}
          />
        ) : (
          <>
            <SafeModeRow environmentId={environmentId} on={plugins.some((p) => p.safeMode)} />
            {plugins.map((plugin) => {
              const bytes = diskUse.data?.[plugin.id];
              return (
                <PluginRow
                  key={plugin.id}
                  environmentId={environmentId}
                  plugin={plugin}
                  projects={projects}
                  projectId={projectId}
                  size={
                    bytes !== undefined
                      ? formatBytes(bytes)
                      : diskUse.data === null && diskUse.error === null
                        ? "…"
                        : null
                  }
                />
              );
            })}
          </>
        )}
      </SettingsSection>
      <PluginMarketplaceSection environmentId={environmentId} plugins={plugins ?? []} />
      {plugins
        ?.filter((plugin) => plugin.manifest?.settings?.length || plugin.manifest?.settingsView)
        .map((plugin) => (
          <PluginSettingsSection
            key={`${plugin.id}-settings`}
            environmentId={environmentId}
            plugin={plugin}
          />
        ))}
      {drafts.length > 0 ? (
        <SettingsSection
          title={gt("Drafts")}
          headerAction={
            <RemoveOldDraftsButton environmentId={environmentId} onRemoved={diskUse.refresh} />
          }
          description={
            draftBytes === null
              ? gt("A draft shows only in the thread that made it. Keep it to use it everywhere.")
              : gt(
                  "A draft shows only in the thread that made it. Keep it to use it everywhere. Drafts use {size}.",
                  { size: formatBytes(draftBytes) },
                )
          }
        >
          {drafts.map((draft) => (
            <DraftRow
              key={draft.id}
              environmentId={environmentId}
              draft={draft}
              size={diskUse.data?.[draft.id]}
            />
          ))}
        </SettingsSection>
      ) : null}
    </>
  );
}

function SafeModeRow({
  environmentId,
  on,
}: {
  readonly environmentId: EnvironmentId;
  readonly on: boolean;
}) {
  const gt = useGT();
  const canManage = useAtomValue(pluginEnvironment.setSafeMode.permissionAtom(environmentId));
  const setSafeMode = useAtomCommand(pluginEnvironment.setSafeMode, {
    label: "turn plugin safe mode on or off",
  });
  const releaseHeldViews = useAtomSet(pluginCrashOfferAtom);
  const [requested, setRequested] = useState<boolean | null>(null);
  const toggle = async (enabled: boolean) => {
    setRequested(enabled);
    await setSafeMode({ environmentId, input: { enabled } });
    if (!enabled) releaseHeldViews(false);
    setRequested(null);
  };
  return (
    <SettingsRow
      title={gt("Safe mode")}
      description={
        on
          ? gt(
              "Every plugin is off until you turn safe mode off. Fix or turn off the one that broke.",
            )
          : gt("Turns every plugin off without changing which ones are on.")
      }
      control={
        canManage ? (
          <Switch
            checked={requested ?? on}
            disabled={requested !== null}
            onCheckedChange={(enabled) => void toggle(enabled)}
            aria-label={gt("Safe mode")}
          />
        ) : null
      }
    />
  );
}

const draftId = (draft: PluginInfo) => parseDraftPluginKey(draft.id)?.pluginId ?? draft.id;

function RemoveOldDraftsButton({
  environmentId,
  onRemoved,
}: {
  readonly environmentId: EnvironmentId;
  readonly onRemoved: () => void;
}) {
  const gt = useGT();
  const canManage = useAtomValue(pluginEnvironment.removeOldDrafts.permissionAtom(environmentId));
  const removeOldDrafts = useAtomCommand(pluginEnvironment.removeOldDrafts, {
    label: "remove old draft plugins",
  });
  const [busy, setBusy] = useState(false);
  if (!canManage) return null;
  const remove = async () => {
    const message = gt("Delete every draft nobody changed in the last week?");
    if (
      !(
        (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message)
      )
    ) {
      return;
    }
    setBusy(true);
    const result = await removeOldDrafts({ environmentId, input: {} });
    setBusy(false);
    if (!AsyncResult.isSuccess(result)) return;
    onRemoved();
    toastManager.add({
      type: "success",
      title:
        result.value === 0
          ? gt("No draft is older than a week.")
          : gt("Removed {count, plural, one {{count} draft} other {{count} drafts}}.", {
              count: result.value,
            }),
    });
  };
  return (
    <Button size="xs" variant="ghost" disabled={busy} onClick={() => void remove()}>
      {gt("Remove old drafts")}
    </Button>
  );
}

function DraftRow({
  environmentId,
  draft,
  size,
}: {
  readonly environmentId: EnvironmentId;
  readonly draft: PluginInfo;
  readonly size: number | undefined;
}) {
  const gt = useGT();
  const name = draft.manifest?.name ?? draftId(draft);
  const threadId = draft.draftThreadId!;
  const thread = useThreadShell(scopeThreadRef(environmentId, threadId));
  return (
    <SettingsRow
      data-plugin-id={draft.id}
      title={name}
      description={
        draft.error !== undefined ? (
          <span className="whitespace-pre-wrap break-words font-mono text-destructive-foreground">
            {draft.error}
          </span>
        ) : (
          <Link
            to="/$environmentId/$threadId"
            params={{ environmentId, threadId }}
            className="underline-offset-2 hover:underline"
          >
            {thread?.title ?? gt("Open its thread")}
          </Link>
        )
      }
      control={
        <span className="flex items-center gap-2">
          {size === undefined ? null : (
            <span className="text-xs tabular-nums text-muted-foreground">{formatBytes(size)}</span>
          )}
          <DraftPluginActions environmentId={environmentId} draft={draft} />
        </span>
      }
    />
  );
}

function ConnectorsSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const connectors = useConnectors(environmentId);
  if (connectors === null || connectors.length === 0) return null;
  return (
    <SettingsSection
      title={gt("Connectors")}
      description={gt(
        "APIs plugins read with your credential. Each is set up once for every plugin.",
      )}
    >
      {connectors.map((connector) => (
        <SettingsRow
          key={connector.id}
          data-connector-id={connector.id}
          title={connector.definition?.name ?? connector.id}
          description={
            connector.error !== undefined ? (
              <span className="whitespace-pre-wrap break-words font-mono text-destructive-foreground">
                {connector.error}
              </span>
            ) : (
              connector.definition?.baseUrl
            )
          }
          control={
            <span className="flex items-center gap-3">
              <ConnectorStatusBadge connector={connector} />
              {connector.connected ? (
                <>
                  {connector.expired ? (
                    <ConnectorConnectButton environmentId={environmentId} connector={connector} />
                  ) : (
                    <ConnectorConnectButton
                      environmentId={environmentId}
                      connector={connector}
                      replace
                    />
                  )}
                  <ConnectorDisconnectButton environmentId={environmentId} connector={connector} />
                </>
              ) : (
                <ConnectorConnectButton environmentId={environmentId} connector={connector} />
              )}
            </span>
          }
        />
      ))}
    </SettingsSection>
  );
}

function PluginRow({
  environmentId,
  plugin,
  projects,
  projectId,
  size,
}: {
  readonly environmentId: EnvironmentId;
  readonly plugin: PluginInfo;
  readonly projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly title: string;
    readonly workspaceRoot: string;
  }>;
  readonly projectId: ProjectId | undefined;
  readonly size: string | null;
}) {
  const gt = useGT();
  const failed = plugin.error !== undefined;
  const name = plugin.manifest?.name ?? plugin.id;
  const unconnected = missingConnectors(plugin.connectors);
  const missingMcpServers = useMissingMcpServers(environmentId, plugin.manifest?.mcpServers);
  const canManage = useAtomValue(pluginEnvironment.setEnabled.permissionAtom(environmentId));
  const canManageProjects = useAtomValue(
    pluginEnvironment.setProjectEnabled.permissionAtom(environmentId),
  );
  const setEnabled = useAtomCommand(pluginEnvironment.setEnabled, {
    label: "turn plugin on or off",
  });
  const remove = useAtomCommand(pluginEnvironment.delete, { label: "delete plugin" });
  const fixWithAgent = useFixPluginWithAgent();
  const canInstallSkills = useAtomValue(
    pluginEnvironment.installSkill.permissionAtom(environmentId),
  );
  const installSkillCommand = useAtomCommand(pluginEnvironment.installSkill, {
    label: "install plugin skill",
  });
  const [installingSkill, setInstallingSkill] = useState<string | null>(null);
  const installSkill = async (skill: string) => {
    setInstallingSkill(skill);
    await installSkillCommand({ environmentId, input: { pluginId: plugin.id, skill } });
    setInstallingSkill(null);
  };
  const setProjectEnabled = useAtomCommand(pluginEnvironment.setProjectEnabled, {
    label: "turn plugin on or off for project",
  });
  // Turning a plugin on rebuilds it first, so show the requested state until the server answers.
  const [requested, setRequested] = useState<boolean | null>(null);
  const [updatingProject, setUpdatingProject] = useState(false);
  const toggle = async (enabled: boolean) => {
    setRequested(enabled);
    await setEnabled({ environmentId, input: { pluginId: plugin.id, enabled } });
    setRequested(null);
  };
  const deletePlugin = async () => {
    const message = gt("Delete {name}? Its folder and everything in it are removed for good.", {
      name,
    });
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (confirmed) await remove({ environmentId, input: { pluginId: plugin.id } });
  };
  const toggleForProject = async (projectId: ProjectId, enabled: boolean) => {
    setUpdatingProject(true);
    await setProjectEnabled({ environmentId, input: { pluginId: plugin.id, projectId, enabled } });
    setUpdatingProject(false);
  };
  return (
    <Collapsible>
      <SettingsRow
        data-plugin-id={plugin.id}
        title={
          <span className="flex items-center gap-2">
            {name}
            {plugin.manifest ? (
              <span className="text-xs font-normal text-muted-foreground">
                {plugin.manifest.version}
              </span>
            ) : null}
          </span>
        }
        description={
          failed ? (
            <span className="whitespace-pre-wrap break-words font-mono text-destructive-foreground">
              {plugin.error}
            </span>
          ) : projectId !== undefined && plugin.disabled ? (
            gt("Off on this machine")
          ) : (
            plugin.manifest?.description || plugin.id
          )
        }
        control={
          <span className="flex items-center gap-3">
            {plugin.disabled
              ? null
              : unconnected.map((connector) =>
                  connector.definition ? (
                    <ConnectorConnectButton
                      key={connector.id}
                      environmentId={environmentId}
                      connector={connector}
                    />
                  ) : canManage ? (
                    <PluginAddConnectorButton
                      key={connector.id}
                      environmentId={environmentId}
                      pluginId={plugin.id}
                      connectorId={connector.id}
                    />
                  ) : (
                    <Badge key={connector.id} size="sm" variant="error">
                      {gt("Needs {name}", { name: connector.id })}
                    </Badge>
                  ),
                )}
            {plugin.disabled
              ? null
              : missingMcpServers.map((name) => <McpServerNeededButton key={name} name={name} />)}
            {(plugin.missingSkills ?? []).map((skill) =>
              skill.shipped && canInstallSkills ? (
                <Button
                  key={skill.name}
                  size="xs"
                  variant="outline"
                  disabled={installingSkill !== null}
                  onClick={() => void installSkill(skill.name)}
                >
                  {gt("Needs {name} · Install it", { name: skill.name })}
                </Button>
              ) : (
                <Badge key={skill.name} size="sm" variant="error">
                  {gt("Needs {name}", { name: skill.name })}
                </Badge>
              ),
            )}
            {size === null ? null : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="text-xs tabular-nums text-muted-foreground">{size}</span>
                  }
                />
                <TooltipPopup>{gt("Disk use")}</TooltipPopup>
              </Tooltip>
            )}
            {plugin.disabled || plugin.safeMode ? (
              <Badge size="sm" variant="outline">
                {gt("Off", { $context: "plugin status" })}
              </Badge>
            ) : (
              <Badge size="sm" variant={failed ? "error" : "success"}>
                {failed
                  ? gt("Failed", { $context: "plugin status" })
                  : gt("Loaded", { $context: "plugin status" })}
              </Badge>
            )}
            {failed ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => void fixWithAgent(environmentId, plugin)}
              >
                {gt("Fix with agent", { $context: "opens a new thread to fix a failed plugin" })}
              </Button>
            ) : null}
            {projectId === undefined && projects.length > 0 ? (
              <CollapsibleTrigger
                render={
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={gt("Projects for {name}", { name })}
                  />
                }
              >
                {gt("Projects")}
              </CollapsibleTrigger>
            ) : null}
            {canManage ? (
              <>
                <PluginPublishButton environmentId={environmentId} plugin={plugin} />
                <PluginExportButton environmentId={environmentId} plugin={plugin} />
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  onClick={() => void deletePlugin()}
                  aria-label={gt("Delete {name}", { name })}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
                {projectId === undefined ? (
                  <Switch
                    checked={requested ?? !plugin.disabled}
                    disabled={requested !== null}
                    onCheckedChange={(enabled) => void toggle(enabled)}
                    aria-label={gt("Turn {name} on", { name })}
                  />
                ) : null}
              </>
            ) : null}
            {projectId !== undefined && canManageProjects ? (
              <Switch
                checked={isPluginEnabledForProject(plugin, projectId)}
                disabled={plugin.disabled || updatingProject}
                onCheckedChange={(enabled) => void toggleForProject(projectId, enabled)}
                aria-label={gt("Turn {name} on for this project", { name })}
              />
            ) : null}
          </span>
        }
      />
      {projectId === undefined && projects.length > 0 ? (
        <CollapsiblePanel animate={false} className="ms-4">
          {projects.map((project) => (
            <SettingsRow
              key={project.id}
              title={project.title}
              description={project.workspaceRoot}
              control={
                <Switch
                  checked={!plugin.disabledIn?.includes(project.id)}
                  disabled={
                    !canManageProjects || plugin.disabled || requested !== null || updatingProject
                  }
                  onCheckedChange={(enabled) => void toggleForProject(project.id, enabled)}
                  aria-label={gt("Turn {name} on for {project}", { name, project: project.title })}
                />
              }
            />
          ))}
        </CollapsiblePanel>
      ) : null}
      {projectId === undefined && !plugin.disabled ? (
        <PluginViewPlacementRows environmentId={environmentId} plugin={plugin} />
      ) : null}
    </Collapsible>
  );
}

/** Where each view shows, for views that allow more than one placement. Saved on this machine. */
function PluginViewPlacementRows({
  environmentId,
  plugin,
}: {
  readonly environmentId: EnvironmentId;
  readonly plugin: PluginInfo;
}) {
  const gt = useGT();
  const canMove = useAtomValue(pluginEnvironment.setViewPlacements.permissionAtom(environmentId));
  const setViewPlacements = useAtomCommand(pluginEnvironment.setViewPlacements, {
    label: "move plugin view",
  });
  const views = (plugin.manifest?.views ?? []).filter((view) => view.placements.length > 1);
  if (!canMove || views.length === 0) return null;
  const labels: Record<PluginViewPlacement, string> = {
    chat: gt("Chat", { $context: "plugin view placement" }),
    "side-panel": gt("Side panel", { $context: "plugin view placement" }),
    page: gt("Page", { $context: "plugin view placement" }),
    "home-widget": gt("Home", { $context: "plugin view placement, the new-thread screen" }),
    "status-item": gt("Status", { $context: "plugin view placement, above the sidebar footer" }),
  };
  return (
    <div className="ms-4">
      {views.map((view) => (
        <SettingsRow
          key={view.id}
          title={view.title}
          description={gt("Where this view shows")}
          control={
            <ToggleGroup
              multiple
              value={[...pluginViewPlacements(plugin, view)]}
              onValueChange={(next) => {
                const placements = view.placements.filter((placement) => next.includes(placement));
                const [first, ...rest] = placements;
                // At least one: removing a view altogether is turning its plugin off.
                if (first === undefined) return;
                void setViewPlacements({
                  environmentId,
                  input: { pluginId: plugin.id, viewId: view.id, placements: [first, ...rest] },
                });
              }}
              aria-label={gt("Where {view} shows", { view: view.title })}
            >
              {view.placements.map((placement) => (
                <ToggleGroupItem key={placement} value={placement}>
                  {labels[placement]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          }
        />
      ))}
    </div>
  );
}
