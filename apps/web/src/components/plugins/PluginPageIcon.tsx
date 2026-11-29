import { PuzzleIcon } from "lucide-react";
import { createElement, lazy, Suspense } from "react";

const ManifestIcon = lazy(() =>
  import("~/lib/lucideIconByName").then(({ lucideIconByName }) => ({
    default: ({ name, className }: { name: string; className?: string | undefined }) =>
      createElement(lucideIconByName(name) ?? PuzzleIcon, { "aria-hidden": true, className }),
  })),
);

export function PluginPageIcon(props: { name: string; className?: string | undefined }) {
  return (
    <Suspense fallback={<PuzzleIcon aria-hidden className={props.className} />}>
      <ManifestIcon {...props} />
    </Suspense>
  );
}
