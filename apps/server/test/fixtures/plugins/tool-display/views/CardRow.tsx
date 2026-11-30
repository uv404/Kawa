type Call = { input?: { title?: string }; output?: unknown; status?: string };

export default function CardRow({ input }: { input?: Call }) {
  return (
    <div className="rounded-md border px-3 py-2 text-sm" data-testid="card-row">
      Card added: {input?.input?.title ?? "…"} ({input?.status ?? "unknown"})
    </div>
  );
}
