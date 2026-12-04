import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { isPluginEnabledForProject, type EnvironmentId, type ProjectId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { PuzzleIcon } from "lucide-react";
import { Suspense, use, useEffect, useState, type ReactNode } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { keptPluginId, pluginEnvironment, usePlugins } from "~/state/plugins";
import { useAtomCommand } from "~/state/use-atom-command";

import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Spinner } from "../ui/spinner";
import { ConnectorsNeeded, missingConnectors, useMissingMcpServers } from "./ConnectorConnect";
import { DraftPluginActions } from "./DraftPluginActions";
import { markPluginViewsOpen, pluginCrashOfferAtom } from "./pluginCrashGuard";
import { PluginViewContext } from "./pluginViewHooks";
import {
  fetchPluginFile,
  pluginViewLoad,
  type PluginCall,
  type PluginFetchFile,
  type PluginInteractionActions,
} from "./pluginViews";

function PluginViewProblem(props: { error: string; onRetry: () => void }) {
  const gt = useGT();
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <PuzzleIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{gt("This plugin view could not load")}</EmptyTitle>
        <EmptyDescription>
          <span className="whitespace-pre-wrap break-words">{props.error}</span>
        </EmptyDescription>
      </EmptyHeader>
      <Button size="sm" variant="outline" onClick={props.onRetry}>
        <T>Retry</T>
      </Button>
    </Empty>
  );
}

function PluginTurnedOff({ forProject }: { forProject: boolean }) {
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <PuzzleIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          {forProject ? (
            <T>This plugin is turned off for this project</T>
          ) : (
            <T>This plugin is turned off</T>
          )}
        </EmptyTitle>
        <EmptyDescription>
          <T>Turn it back on in Settings to see this view again.</T>
        </EmptyDescription>
      </EmptyHeader>
      <Button render={<Link to="/settings/plugins" />} size="sm" variant="outline">
        <T>Open Plugins settings</T>
      </Button>
    </Empty>
  );
}

function LoadedPluginView(props: {
  environmentId: EnvironmentId;
  pluginId: string;
  viewId: string;
  projectId?: ProjectId | undefined;
  version: string;
  call: PluginCall;
  fetchFile: PluginFetchFile;
  input: unknown;
  actions: PluginInteractionActions | undefined;
  onRetry: () => void;
  fallback: ReactNode | undefined;
}) {
  const gt = useGT();
  const load = use(
    pluginViewLoad(
      props.environmentId,
      props.pluginId,
      props.viewId,
      props.version,
      props.projectId,
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks localStorage so a freeze is seen on the next start
  useEffect(markPluginViewsOpen, []);
  if (!load.ok) {
    return props.fallback ?? <PluginViewProblem error={load.error} onRetry={props.onRetry} />;
  }
  const View = load.View;
  return (
    <RenderErrorBoundary
      resetKeys={[props.version]}
      fallback={
        props.fallback ?? (
          <PluginViewProblem
            error={gt("The view stopped with an error.")}
            onRetry={props.onRetry}
          />
        )
      }
    >
      <View call={props.call} fetchFile={props.fetchFile} input={props.input} {...props.actions} />
    </RenderErrorBoundary>
  );
}

/** A plugin's view, mounted in the app's own window with the app's React. */
export function PluginViewPanel(props: {
  environmentId: EnvironmentId;
  pluginId: string;
  viewId: string;
  projectId?: ProjectId | undefined;
  /** False while the placement is mounted but not shown; push and timers pause. */
  shown: boolean;
  /** Left out, the view gets the input it was pinned from chat with, if any. */
  input?: unknown;
  /** Shown instead of the view whenever it cannot show, as in a tool call's custom display. */
  fallback?: ReactNode;
  /** Given to a `pendingInteractions` view as `submit` and `cancel`. */
  actions?: PluginInteractionActions;
}) {
  const gt = useGT();
  const [attempt, setAttempt] = useState(0);
  const plugins = usePlugins(props.environmentId);
  // A tab or chat row opened on a draft follows it once the draft is kept.
  const pluginId = keptPluginId(plugins, props.pluginId);
  // A saved edit changes the revision, which loads the rebuilt view in place.
  const plugin = plugins.find((entry) => entry.id === pluginId);
  const revision = plugin?.revision ?? "";
  const callCommand = useAtomCommand(pluginEnvironment.call, { reportFailure: false });
  // Stable: views pass it to effect dependencies.
  const call = useStableCallback(async (method: string, input?: unknown) => {
    const result = await callCommand({
      environmentId: props.environmentId,
      input: {
        pluginId,
        method,
        input,
        ...(props.projectId === undefined ? {} : { projectId: props.projectId }),
      },
    });
    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      throw error instanceof Error ? error : new Error(String(error));
    }
    return result.value;
  });
  const unconnected = missingConnectors(plugin?.connectors);
  const missingMcpServers = useMissingMcpServers(props.environmentId, plugin?.manifest?.mcpServers);
  const fetchFile = useStableCallback((url: string) =>
    fetchPluginFile(props.environmentId, pluginId, url),
  );
  const waitingForCrashOffer = useAtomValue(pluginCrashOfferAtom);
  if (waitingForCrashOffer) return props.fallback ?? null;
  if (plugin && !isPluginEnabledForProject(plugin, props.projectId)) {
    return props.fallback ?? <PluginTurnedOff forProject={!plugin.disabled && !plugin.safeMode} />;
  }
  if (unconnected.length > 0 || missingMcpServers.length > 0) {
    return (
      props.fallback ?? (
        <ConnectorsNeeded
          environmentId={props.environmentId}
          missing={unconnected}
          missingMcpServers={missingMcpServers}
        />
      )
    );
  }
  return (
    <div data-tonicode-plugin={pluginId} className="flex min-h-0 flex-1 flex-col overflow-auto">
      {plugin?.draftThreadId !== undefined && props.fallback === undefined ? (
        <div className="sticky top-0 z-10 flex shrink-0 items-center gap-2 border-b bg-card px-3 py-1 text-muted-foreground text-xs">
          <span className="min-w-0 truncate">
            {gt("Draft · shows only in this thread", { $context: "draft plugin" })}
          </span>
          <span className="ms-auto">
            <DraftPluginActions environmentId={props.environmentId} draft={plugin} />
          </span>
        </div>
      ) : null}
      <PluginViewContext
        value={{
          environmentId: props.environmentId,
          pluginId,
          shown: props.shown,
        }}
      >
        <Suspense
          fallback={
            props.fallback ?? (
              <div className="flex flex-1 items-center justify-center">
                <Spinner />
              </div>
            )
          }
        >
          <LoadedPluginView
            environmentId={props.environmentId}
            pluginId={pluginId}
            viewId={props.viewId}
            projectId={props.projectId}
            version={`${revision}#${attempt}`}
            call={call}
            fetchFile={fetchFile}
            input={"input" in props ? props.input : plugin?.viewInputs?.[props.viewId]}
            actions={props.actions}
            onRetry={() => setAttempt((value) => value + 1)}
            fallback={props.fallback}
          />
        </Suspense>
      </PluginViewContext>
    </div>
  );
}
