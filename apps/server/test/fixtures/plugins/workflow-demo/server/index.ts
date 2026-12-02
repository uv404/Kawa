type Api = {
  readonly workflows: {
    readonly start: (input: {
      name: string;
      input?: unknown;
      threadId?: string;
      idempotencyKey?: string;
    }) => Promise<{ runId: string }>;
    readonly signal: (input: {
      runId: string;
      wait: string;
      value?: unknown;
    }) => Promise<"delivered" | "buffered">;
  };
};

export default function workflowDemo(api: Api) {
  return {
    start_review: (input: { readonly topic: string }, context: { readonly threadId?: string }) =>
      api.workflows.start({
        name: "review",
        input: { topic: input.topic },
        idempotencyKey: `review-${input.topic}`,
        ...(context.threadId === undefined ? {} : { threadId: context.threadId }),
      }),
    approve_review: (input: { readonly runId: string }) =>
      api.workflows.signal({ runId: input.runId, wait: "approve", value: "approved" }),
  };
}
