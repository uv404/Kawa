type Fence = { code?: string; language?: string; status?: "streaming" | "closed" | "unclosed" };

export default function FenceCard({ input }: { input?: Fence }) {
  const lines = input?.code ? input.code.split("\n").length : 0;
  return (
    <div className="rounded-md border px-3 py-2 text-sm" data-testid="fence-card">
      Fence card: {lines} lines ({input?.status ?? "unknown"})
    </div>
  );
}
