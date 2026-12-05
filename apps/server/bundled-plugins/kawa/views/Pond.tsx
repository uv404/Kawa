import { useRefresh } from "tonicode";

type Call = (method: string, input?: unknown) => Promise<unknown>;
type Pond = { readonly koi: number; readonly caught: number };

const MAX_KOI_SHOWN = 24;

// Static on purpose: a pond that swims would repaint all day.
export default function PondWidget({ call }: { call: Call }) {
  const { value, error } = useRefresh(() => call("pond") as Promise<Pond>, 30_000);
  const koi = value?.koi ?? 0;
  const status =
    value === undefined
      ? "Looking into the river…"
      : value.caught > 0
        ? "Koi caught in the reeds"
        : koi > 0
          ? "Koi swimming…"
          : "The river is still.";

  return (
    <section className="flex h-full flex-col gap-2 rounded-xl bg-card p-4 text-card-foreground">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Kawa</h2>
        <span
          className={
            value && value.caught > 0 ? "text-xs text-destructive" : "text-xs text-muted-foreground"
          }
        >
          {status}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">Many koi, one river.</p>
      <div className="flex flex-wrap items-center gap-1.5" aria-label={`${koi} koi swimming`}>
        {Array.from({ length: Math.min(koi, MAX_KOI_SHOWN) }, (_, index) => (
          <span key={index} className="inline-block h-2.5 w-4 rounded-full bg-primary" />
        ))}
        {koi > MAX_KOI_SHOWN ? (
          <span className="text-xs text-muted-foreground">+{koi - MAX_KOI_SHOWN}</span>
        ) : null}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </section>
  );
}
