import { useEffect, useState } from "react";

type Call = (method: string, input?: unknown) => Promise<unknown>;
interface Row {
  readonly title: string;
  readonly url: string;
}
interface Activity {
  readonly mergeRequests: ReadonlyArray<Row>;
  readonly issues: ReadonlyArray<Row>;
}

function List({ title, rows }: { title: string; rows: ReadonlyArray<Row> }) {
  return (
    <section className="grid gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">None</p> : null}
      {rows.map((row) => (
        <a
          key={row.url}
          href={row.url}
          target="_blank"
          rel="noreferrer"
          className="truncate text-sm"
        >
          {row.title}
        </a>
      ))}
    </section>
  );
}

export default function ActivityView({ call }: { call: Call }) {
  const [activity, setActivity] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call("activity").then(
      (value) => setActivity(value as Activity),
      (cause: unknown) => setError(String(cause)),
    );
  }, [call]);

  if (error) return <p className="p-3 text-sm text-destructive">{error}</p>;
  if (!activity) return <p className="p-3 text-sm">Loading…</p>;
  return (
    <div className="grid gap-4 p-3">
      <List title="Merge requests" rows={activity.mergeRequests} />
      <List title="Issues" rows={activity.issues} />
    </div>
  );
}
