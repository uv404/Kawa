type Api = {
  readonly ui: {
    readonly requestInput: (input: {
      threadId: string;
      rendererId: string;
      title: string;
      payload?: unknown;
      timeoutMs?: number;
    }) => Promise<
      { status: "submitted"; value: unknown } | { status: "cancelled" } | { status: "timedOut" }
    >;
  };
};

export default function askUser(api: Api) {
  return {
    ask_choice: async (
      input: { readonly question: string; readonly options: ReadonlyArray<string> },
      context: { readonly threadId?: string },
    ) => {
      if (context.threadId === undefined) return "Only an agent in a thread can ask the user.";
      const answer = await api.ui.requestInput({
        threadId: context.threadId,
        rendererId: "choice",
        title: input.question,
        payload: { options: input.options },
      });
      if (answer.status === "submitted") return `The user picked: ${String(answer.value)}`;
      return answer.status === "cancelled"
        ? "The user dismissed the question without answering."
        : "The user did not answer in time.";
    },
  };
}
