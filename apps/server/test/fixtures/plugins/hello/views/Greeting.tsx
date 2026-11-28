import { useEffect, useState } from "react";

type Call = (method: string, input?: unknown) => Promise<unknown>;

export default function Greeting({ call }: { call: Call }) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call("greet", { name: "Tonicode" }).then(
      (result) => setMessage((result as { message: string }).message),
      (cause: unknown) => setError(String(cause)),
    );
  }, [call]);

  if (error) return <p className="p-3 text-sm text-destructive">{error}</p>;
  return <p className="p-3 text-sm">{message ?? "Loading…"}</p>;
}
