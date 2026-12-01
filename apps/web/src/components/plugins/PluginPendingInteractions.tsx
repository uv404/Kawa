import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type PluginInteraction,
  type PluginRespondInteractionInput,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { AsyncResult } from "effect/reactivity";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useEnvironmentScope } from "~/state/session";
import { pluginEnvironment, usePlugins } from "~/state/plugins";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { PluginViewPanel } from "./PluginViewPanel";

const NONE: ReadonlyArray<PluginInteraction> = [];

function PendingInteraction(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId | undefined;
  interaction: PluginInteraction;
}) {
  const gt = useGT();
  const { interaction } = props;
  const plugins = usePlugins(props.environmentId);
  const canRespond = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const respondCommand = useAtomCommand(pluginEnvironment.respondInteraction, {
    reportFailure: false,
  });
  const respond = useStableCallback(async (input: PluginRespondInteractionInput) => {
    const result = await respondCommand({ environmentId: props.environmentId, input });
    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      throw error instanceof Error ? error : new Error(String(error));
    }
  });
  const actions = {
    submit: (value: unknown) => respond({ id: interaction.id, action: "submit", value }),
    cancel: () => respond({ id: interaction.id, action: "cancel" }),
  };
  const viewId = plugins
    .find((plugin) => plugin.id === interaction.pluginId)
    ?.manifest?.pendingInteractions?.find(
      (entry) => entry.renderer === interaction.rendererId,
    )?.view;
  const unavailable = (
    <p className="text-muted-foreground">
      <T>This form cannot show. Cancel it so the agent can continue.</T>
    </p>
  );
  return (
    <section
      aria-label={interaction.title}
      className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3 text-xs"
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-medium">{interaction.title}</p>
        {/* Always here, so a broken or missing view never leaves the agent waiting. */}
        <Button
          size="compact"
          variant="ghost"
          disabled={!canRespond}
          onClick={() => void actions.cancel().catch(() => undefined)}
        >
          {gt("Cancel", { $context: "plugin form" })}
        </Button>
      </div>
      {viewId === undefined ? (
        unavailable
      ) : (
        <PluginViewPanel
          environmentId={props.environmentId}
          pluginId={interaction.pluginId}
          viewId={viewId}
          projectId={props.projectId}
          input={interaction}
          shown
          fallback={unavailable}
          {...(canRespond ? { actions } : {})}
        />
      )}
    </section>
  );
}

function ThreadInteractions(props: {
  threadRef: ScopedThreadRef;
  projectId: ProjectId | undefined;
}) {
  const { environmentId, threadId } = props.threadRef;
  const interactions = AsyncResult.getOrElse(
    useAtomValue(pluginEnvironment.interactions({ environmentId, input: { threadId } })),
    () => NONE,
  );
  if (interactions.length === 0) return null;
  return (
    <div className="mb-2 flex max-h-96 flex-col gap-2 overflow-auto">
      {interactions.map((interaction) => (
        <PendingInteraction
          key={interaction.id}
          environmentId={environmentId}
          projectId={props.projectId}
          interaction={interaction}
        />
      ))}
    </div>
  );
}

/** Forms plugin server code is waiting on in this thread, above the composer. */
export function PluginPendingInteractions(props: {
  threadRef: ScopedThreadRef | null;
  projectId: ProjectId | undefined;
}) {
  return props.threadRef === null ? null : (
    <ThreadInteractions threadRef={props.threadRef} projectId={props.projectId} />
  );
}
