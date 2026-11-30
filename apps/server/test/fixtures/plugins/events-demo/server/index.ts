interface TurnFinished {
  readonly threadId: string;
  readonly runId: string;
  readonly status: string;
}

interface PluginApi {
  readonly on: (name: "turn.finished", handler: (event: TurnFinished) => unknown) => void;
}

export default function eventsDemo(api: PluginApi) {
  const finished: Array<TurnFinished> = [];
  api.on("turn.finished", (event) => {
    finished.push(event);
  });
  // A slow handler and a failing one: neither delays Tonicode or the handler above.
  api.on("turn.finished", () => new Promise((resolve) => setTimeout(resolve, 60_000)));
  api.on("turn.finished", () => {
    throw new Error("handler failed on purpose");
  });
  return { finished: () => finished };
}
