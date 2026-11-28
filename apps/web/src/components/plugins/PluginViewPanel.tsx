import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PuzzleIcon } from "lucide-react";
import { Suspense, use, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { pluginEnvironment, usePlugins } from "~/state/plugins";
import { useAtomCommand } from "~/state/use-atom-command";

import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Spinner } from "../ui/spinner";
import { pluginViewLoad, type PluginCall } from "./pluginViews";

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

function LoadedPluginView(props: {
  pluginId: string;
  viewId: string;
  version: string;
  call: PluginCall;
  onRetry: () => void;
}) {
  const gt = useGT();
  const load = use(pluginViewLoad(props.pluginId, props.viewId, props.version));
  if (!load.ok) return <PluginViewProblem error={load.error} onRetry={props.onRetry} />;
  const View = load.View;
  return (
    <RenderErrorBoundary
      resetKeys={[props.version]}
      fallback={
        <PluginViewProblem error={gt("The view stopped with an error.")} onRetry={props.onRetry} />
      }
    >
      <View call={props.call} />
    </RenderErrorBoundary>
  );
}

/** A plugin's view, mounted in the app's own window with the app's React. */
export function PluginViewPanel(props: {
  environmentId: EnvironmentId;
  pluginId: string;
  viewId: string;
}) {
  const [attempt, setAttempt] = useState(0);
  // A saved edit changes the revision, which loads the rebuilt view in place.
  const revision =
    usePlugins(props.environmentId).find((plugin) => plugin.id === props.pluginId)?.revision ?? "";
  const callCommand = useAtomCommand(pluginEnvironment.call, { reportFailure: false });
  // Stable: views pass it to effect dependencies.
  const call = useStableCallback(async (method: string, input?: unknown) => {
    const result = await callCommand({
      environmentId: props.environmentId,
      input: { pluginId: props.pluginId, method, input },
    });
    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      throw error instanceof Error ? error : new Error(String(error));
    }
    return result.value;
  });
  return (
    <div
      data-tonicode-plugin={props.pluginId}
      className="flex min-h-0 flex-1 flex-col overflow-auto"
    >
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center">
            <Spinner />
          </div>
        }
      >
        <LoadedPluginView
          pluginId={props.pluginId}
          viewId={props.viewId}
          version={`${revision}#${attempt}`}
          call={call}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      </Suspense>
    </div>
  );
}
