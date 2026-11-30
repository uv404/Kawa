import { useEffect, useState } from "react";

type Call = (method: string, input?: unknown) => Promise<unknown>;

export default function Greeting({ call, input }: { call: Call; input?: { name?: string } }) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call("greet", { name: input?.name ?? "Tonicode" }).then(
      (result) => setMessage((result as { message: string }).message),
      (cause: unknown) => setError(String(cause)),
    );
  }, [call, input?.name]);

  if (error) return <p className="p-3 text-sm text-destructive">{error}</p>;
  return <p className="p-3 text-sm">{message ?? "Loading…"}</p>;
}
