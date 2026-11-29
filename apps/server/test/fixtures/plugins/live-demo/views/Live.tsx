import { useChannel, useRefresh } from "tonicode";

type Call = (method: string, input?: unknown) => Promise<unknown>;

export default function Live({ call }: { call: Call }) {
  const count = useChannel("count");
  const clock = useRefresh(() => call("now") as Promise<string>, 30_000);

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      <div>
        <div className="text-muted-foreground">Server clock (timer, every 30 s)</div>
        <div className="font-mono text-lg">
          {clock.value ? new Date(clock.value).toLocaleTimeString() : "Loading…"}
        </div>
        {clock.error ? <div className="text-destructive">{clock.error}</div> : null}
      </div>
      <div>
        <div className="text-muted-foreground">Counter (push channel)</div>
        <div className="font-mono text-lg">{count === undefined ? "Waiting…" : String(count)}</div>
      </div>
      <button
        type="button"
        className="self-start rounded-md border px-2 py-1"
        onClick={() => void call("burst", { times: 100 })}
      >
        Publish 100 at once
      </button>
    </div>
  );
}
