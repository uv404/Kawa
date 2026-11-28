import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, PluginInfo } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";

import { formatBytes } from "../../lib/formatBytes";
import { useEnvironmentQuery } from "../../state/query";
import { pluginEnvironment } from "../../state/plugins";
import { Badge } from "../ui/badge";
import { Skeleton } from "../ui/skeleton";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";

export function PluginsSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { environment } = useSettingsScope();
  const environmentId =
    environment?.connection.phase === "connected" ? environment.environmentId : null;
  return (
    <SettingsPageContainer>
      {environmentId === null ? (
        <SettingsSection {...searchableSetting("plugins")}>
          <SettingsRow title={gt("Connect an environment to see its plugins.")} />
        </SettingsSection>
      ) : (
        <PluginsSection key={environmentId} environmentId={environmentId} />
      )}
    </SettingsPageContainer>
  );
}

function PluginsSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const result = useAtomValue(pluginEnvironment.list({ environmentId, input: {} }));
  const plugins = AsyncResult.getOrElse(result, () => null);
  // Walks every plugin folder, so it runs when this page opens rather than on each reload.
  const diskUse = useEnvironmentQuery(pluginEnvironment.diskUse({ environmentId, input: {} }));
  return (
    <SettingsSection
      {...searchableSetting("plugins")}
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
        plugins.map((plugin) => {
          const bytes = diskUse.data?.[plugin.id];
          return (
            <PluginRow
              key={plugin.id}
              plugin={plugin}
              size={bytes !== undefined ? formatBytes(bytes) : diskUse.error === null ? "…" : null}
            />
          );
        })
      )}
    </SettingsSection>
  );
}

function PluginRow({
  plugin,
  size,
}: {
  readonly plugin: PluginInfo;
  readonly size: string | null;
}) {
  const gt = useGT();
  const failed = plugin.error !== undefined;
  return (
    <SettingsRow
      data-plugin-id={plugin.id}
      title={
        <span className="flex items-center gap-2">
          {plugin.manifest?.name ?? plugin.id}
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
        ) : (
          plugin.manifest?.description || plugin.id
        )
      }
      control={
        <span className="flex items-center gap-3">
          {size === null ? null : (
            <Tooltip>
              <TooltipTrigger
                render={<span className="text-xs tabular-nums text-muted-foreground">{size}</span>}
              />
              <TooltipPopup>{gt("Disk use")}</TooltipPopup>
            </Tooltip>
          )}
          <Badge size="sm" variant={failed ? "error" : "success"}>
            {failed
              ? gt("Failed", { $context: "plugin status" })
              : gt("Loaded", { $context: "plugin status" })}
          </Badge>
        </span>
      }
    />
  );
}
