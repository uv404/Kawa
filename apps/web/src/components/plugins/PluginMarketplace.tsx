import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  PluginInfo,
  PluginMarketplaceAction,
  PluginMarketplaceStatus,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { pluginEnvironment } from "../../state/plugins";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";

const useMarketplaceStatus = (environmentId: EnvironmentId): PluginMarketplaceStatus | null =>
  AsyncResult.getOrElse(
    useAtomValue(pluginEnvironment.marketplace({ environmentId, input: {} })),
    () => null,
  );

function useMarketplaceAction(environmentId: EnvironmentId) {
  const gt = useGT();
  const run = useAtomCommand(pluginEnvironment.marketplaceAction, {
    label: "plugin marketplace",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const act = async (input: PluginMarketplaceAction) => {
    setBusy(true);
    const result = await run({ environmentId, input });
    setBusy(false);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("The marketplace action failed"),
        description: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
    return result._tag === "Success" ? result.value : null;
  };
  return { act, busy };
}

/** The team marketplace in the Plugins tab: its URL, its plugins, and updates or rollbacks. */
export function PluginMarketplaceSection({
  environmentId,
  plugins,
}: {
  readonly environmentId: EnvironmentId;
  readonly plugins: ReadonlyArray<PluginInfo>;
}) {
  const gt = useGT();
  const status = useMarketplaceStatus(environmentId);
  const canManage = useAtomValue(pluginEnvironment.marketplaceAction.permissionAtom(environmentId));
  const { act, busy } = useMarketplaceAction(environmentId);
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState("");
  if (status === null) return null;

  const save = async () => {
    if ((await act({ action: "set", url: url.trim() || null })) !== null) setEditing(false);
  };
  const install = async (pluginId: string) => {
    const local = plugins.find((plugin) => plugin.id === pluginId);
    if (local !== undefined && !status.installed.includes(pluginId)) {
      const message = gt("Replace {name}? Its data stays.", {
        name: local.manifest?.name ?? pluginId,
      });
      const confirmed =
        (await requestConfirmDialog(message, { variant: "destructive" })) ??
        window.confirm(message);
      if (!confirmed) return;
    }
    await act({ action: "install", pluginId, overwrite: local !== undefined });
  };
  const showUrlForm = canManage && (editing || status.url === undefined);

  return (
    <SettingsSection
      title={gt("Marketplace")}
      description={gt(
        "Your team's plugins, from a Git repository. Updates show here; nothing installs on its own.",
      )}
      headerAction={
        canManage && status.url !== undefined ? (
          <span className="flex items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void act({ action: "check" })}
            >
              {gt("Check now")}
            </Button>
            {Object.keys(status.updates).length > 0 ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void act({ action: "update" })}
              >
                {gt("Update all")}
              </Button>
            ) : null}
          </span>
        ) : null
      }
    >
      {showUrlForm ? (
        <SettingsRow
          title={gt("Marketplace URL")}
          description={gt("The Git URL your team publishes plugins to.")}
          control={
            <span className="flex items-center gap-2">
              <Input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://gitlab.example.com/team/tonicode-plugins.git"
                spellCheck={false}
                disabled={busy}
                aria-label={gt("Marketplace URL")}
              />
              <Button size="xs" disabled={busy} onClick={() => void save()}>
                {gt("Save")}
              </Button>
            </span>
          }
        />
      ) : status.url !== undefined ? (
        <SettingsRow
          title={status.url}
          description={
            status.error !== undefined ? (
              <span className="whitespace-pre-wrap break-words text-destructive-foreground">
                {status.error}
              </span>
            ) : status.plugins.length === 0 ? (
              gt("No plugins published yet.")
            ) : undefined
          }
          control={
            canManage ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setUrl(status.url ?? "");
                  setEditing(true);
                }}
              >
                {gt("Change")}
              </Button>
            ) : null
          }
        />
      ) : (
        <SettingsRow title={gt("No marketplace is set.")} />
      )}
      {status.plugins.map((plugin) => {
        const update = status.updates[plugin.id];
        const installed = status.installed.includes(plugin.id);
        return (
          <SettingsRow
            key={plugin.id}
            data-marketplace-plugin-id={plugin.id}
            title={
              <span className="flex items-center gap-2">
                {plugin.id}
                {plugin.version ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    {plugin.version}
                  </span>
                ) : null}
              </span>
            }
            description={plugin.description || undefined}
            control={
              <span className="flex items-center gap-2">
                {update !== undefined ? (
                  <Badge size="sm" variant={update.rollback ? "warning" : "info"}>
                    {update.rollback
                      ? gt("Rolled back to {version}", { version: update.available })
                      : gt("Update available: {version}", { version: update.available })}
                  </Badge>
                ) : installed ? (
                  <Badge size="sm" variant="outline">
                    {gt("Installed", { $context: "plugin status" })}
                  </Badge>
                ) : null}
                {canManage && update !== undefined ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void act({ action: "update", pluginId: plugin.id })}
                  >
                    {gt("Update", { $context: "verb, installs a plugin's new version" })}
                  </Button>
                ) : null}
                {canManage && !installed ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void install(plugin.id)}
                  >
                    {gt("Install", { $context: "verb, installs a plugin" })}
                  </Button>
                ) : null}
              </span>
            }
          />
        );
      })}
    </SettingsSection>
  );
}

/** Publish a kept plugin: pushes a branch and opens a merge request, or links to GitLab's form. */
export function PluginPublishButton({
  environmentId,
  plugin,
}: {
  readonly environmentId: EnvironmentId;
  readonly plugin: PluginInfo;
}) {
  const gt = useGT();
  const status = useMarketplaceStatus(environmentId);
  const { act, busy } = useMarketplaceAction(environmentId);
  if (status?.url === undefined || plugin.manifest === undefined) return null;
  const publish = async () => {
    const result = await act({ action: "publish", pluginId: plugin.id });
    const published = result?.published;
    if (published === undefined) return;
    if (published.mergeRequestOpened) {
      toastManager.add({
        type: "success",
        title: gt("Opened a merge request for {name} {version}", {
          name: plugin.id,
          version: published.version,
        }),
        description: gt("Merging it publishes the plugin."),
      });
      return;
    }
    const link = published.createMergeRequestUrl;
    toastManager.add({
      type: "warning",
      title: gt("Pushed {branch}, but could not open the merge request", {
        branch: published.branch,
      }),
      description: published.mergeRequestError,
      ...(link === undefined
        ? {}
        : {
            actionProps: {
              children: gt("Open merge request"),
              onClick: () => window.open(link, "_blank", "noopener"),
            },
          }),
    });
  };
  return (
    <Button size="xs" variant="outline" disabled={busy} onClick={() => void publish()}>
      {gt("Publish", { $context: "verb, publishes a plugin to the team marketplace" })}
    </Button>
  );
}
