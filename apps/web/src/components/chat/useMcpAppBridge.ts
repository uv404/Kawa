import type { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { McpAppHostRefusal, type McpAppHostOptions } from "@t3tools/client-runtime/mcp-apps";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { mcpAppEnvironment } from "~/state/mcpApps";
import { useAtomCommand } from "~/state/use-atom-command";

export const commandFailure = (result: {
  readonly cause: Parameters<typeof squashAtomCommandFailure>[0]["cause"];
}) => {
  const error = squashAtomCommandFailure(result);
  return new McpAppHostRefusal({
    message:
      error instanceof Error && error.message.trim() !== "" ? error.message : "Request failed.",
  });
};

/**
 * Tool calls, messages, and model context for a frame that talks back: an MCP app or an
 * html_render page. Tools that change anything and every message need the user's approval.
 */
export function useMcpAppBridge(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly conversationThreadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly server: string;
  readonly onSendMessage: ((text: string) => Promise<void>) | undefined;
  /** The user's answer, or undefined when no dialog can be shown. */
  readonly ask: (message: string) => Promise<boolean> | undefined;
}) {
  const callToolCommand = useAtomCommand(mcpAppEnvironment.callTool, { reportFailure: false });
  const toolInfo = useAtomCommand(mcpAppEnvironment.toolInfo, { reportFailure: false });
  const updateModelContextCommand = useAtomCommand(mcpAppEnvironment.updateModelContext, {
    reportFailure: false,
  });
  const approve = async (message: string) => {
    const approved = await props.ask(message);
    if (approved === undefined) {
      throw new McpAppHostRefusal({ message: "T3 could not ask for approval here." });
    }
    if (approved !== true) throw new McpAppHostRefusal({ message: "Declined by the user." });
  };
  const scope = { threadId: props.threadId, itemId: props.itemId };

  const callTool = useStableCallback<
    [Parameters<McpAppHostOptions["callTool"]>[0], assertDocumentCurrent?: () => void],
    ReturnType<McpAppHostOptions["callTool"]>
  >(async ({ name, arguments: args }, assertDocumentCurrent) => {
    const { environmentId, server } = props;
    const info = await toolInfo({ environmentId, input: { ...scope, name } });
    assertDocumentCurrent?.();
    if (info._tag !== "Success") throw commandFailure(info);
    if (!info.value.callable) {
      throw new McpAppHostRefusal({ message: "This app cannot call that tool." });
    }
    if (!info.value.readOnly) {
      await approve(
        `${m(msg`Allow ${{ server }} to run ${{ tool: info.value.title ?? name }}?`)}\n${JSON.stringify(args, null, 2)}`,
      );
    }
    assertDocumentCurrent?.();
    const result = await callToolCommand({
      environmentId,
      input: { ...scope, name, arguments: args },
    });
    if (result._tag !== "Success") throw commandFailure(result);
    return result.value;
  });

  const sendMessage = useStableCallback(
    async (text: string, assertDocumentCurrent?: () => void) => {
      const send = props.onSendMessage;
      if (send === undefined) {
        throw new McpAppHostRefusal({ message: "Messages are not available here." });
      }
      await approve(`${m(msg`Send this message from ${{ server: props.server }}?`)}\n${text}`);
      assertDocumentCurrent?.();
      await send(text);
    },
  );

  const updateModelContext = useStableCallback<
    [Parameters<McpAppHostOptions["updateModelContext"]>[0], assertDocumentCurrent?: () => void],
    ReturnType<McpAppHostOptions["updateModelContext"]>
  >(async (context, assertDocumentCurrent) => {
    assertDocumentCurrent?.();
    const result = await updateModelContextCommand({
      environmentId: props.environmentId,
      input: { ...scope, ...context, conversationThreadId: props.conversationThreadId },
    });
    if (result._tag !== "Success") throw commandFailure(result);
  });

  return { callTool, sendMessage, updateModelContext };
}
