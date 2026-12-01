import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { allWorkflowRunNodes, groupWorkflowRuns } from "@t3tools/client-runtime/workflows";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { SquareIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";
import { WorkflowChip, WorkflowStateWord } from "../workflows/WorkflowRunFeed";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS } from "./threadDetailsPanelStyles";

/** The workflow runs this thread started or is about, running and ended alike. */
export function ThreadWorkflowRunsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const enabled = useWorkflowEnvironmentIds().includes(props.environmentId);
  const about = useEnvironmentQuery(
    enabled
      ? serverEnvironment.workflowRunsAbout({
          environmentId: props.environmentId,
          input: { subject: props.threadId },
        })
      : null,
  );
  const canCancel = useAtomValue(
    serverEnvironment.cancelWorkflowRun.permissionAtom(props.environmentId),
  );
  const cancel = useAtomCommand(serverEnvironment.cancelWorkflowRun, {
    label: "thread workflow stop",
  });
  const [busyRunId, setBusyRunId] = useState<string | null>(null);

  if (!about.data || about.data.runs.length === 0) return null;
  const nodes = allWorkflowRunNodes(groupWorkflowRuns([], about.data.runs, about.data.questions));

  const stop = async (runId: string, title: string) => {
    if (busyRunId !== null) return;
    setBusyRunId(runId);
    const confirmed = await (requestConfirmDialog(
      gt("Stop {title}? Its agents stop and the run cannot be resumed.", { title }),
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    const result = confirmed
      ? await cancel({ environmentId: props.environmentId, input: { runId } })
      : null;
    setBusyRunId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not stop the run"),
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };

  return (
    <ThreadDetailsSection
      headingId="thread-details-workflows-heading"
      title={gt("Workflows")}
      data-thread-workflows-panel
    >
      <ul className="m-0 max-h-[13.5rem] list-none overflow-y-auto p-0">
        {nodes.map((node) => (
          <li
            key={node.run.runId}
            className={cn(
              "flex items-center gap-1.5 rounded-lg",
              THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
            )}
          >
            <Link
              to="/workflows"
              search={{ env: props.environmentId, run: node.run.runId }}
              className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset focus-visible:outline-none"
            >
              <WorkflowChip name={node.run.workflow} />
              <span className="min-w-0 flex-1 truncate text-foreground/80">{node.run.title}</span>
              <WorkflowStateWord node={node} />
            </Link>
            {node.run.endedAt === null ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <ThreadDetailsControl
                      size="icon-xs"
                      variant="ghost"
                      part="icon"
                      aria-label={gt("Stop {title}", { title: node.run.title })}
                      disabled={!canCancel || busyRunId !== null}
                      onClick={() => void stop(node.run.runId, node.run.title)}
                    >
                      <SquareIcon className="size-3" />
                    </ThreadDetailsControl>
                  }
                />
                <TooltipPopup>
                  <T>Stop run</T>
                </TooltipPopup>
              </Tooltip>
            ) : null}
          </li>
        ))}
      </ul>
    </ThreadDetailsSection>
  );
}
