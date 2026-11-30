import { useChannel } from "tonicode";

export default function Status() {
  const count = useChannel("count");
  return (
    <div className="flex flex-1 items-center justify-between gap-2 px-2 text-xs">
      <span className="text-muted-foreground">Live count</span>
      <span className="font-mono tabular-nums">{count === undefined ? "…" : String(count)}</span>
    </div>
  );
}
