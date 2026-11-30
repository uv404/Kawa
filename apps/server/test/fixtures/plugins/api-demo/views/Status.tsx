import { useEffect, useState } from "react";

type Call = (method: string, input?: unknown) => Promise<unknown>;

export default function Status({ call }: { call: Call }) {
  const [result, setResult] = useState<{ status: number; body: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call("status").then(
      (value) => setResult(value as { status: number; body: string }),
      (cause: unknown) => setError(String(cause)),
    );
  }, [call]);

  if (error) return <p className="p-3 text-sm text-destructive">{error}</p>;
  if (!result) return <p className="p-3 text-sm">Loading…</p>;
  return (
    <div className="grid gap-2 p-3 text-sm">
      <p>HTTP {result.status}</p>
      <pre className="whitespace-pre-wrap break-words text-xs">{result.body}</pre>
    </div>
  );
}
