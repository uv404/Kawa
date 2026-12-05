import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { T, useGT, useLocale } from "gt-react";
import { XIcon } from "lucide-react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import entries from "~/whatsNew.json";

import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "./ui/dialog";

type WhatsNewEntry = (typeof entries)[number];

const DISMISSED_KEY = "tonicode.whatsNew.dismissedHash";
const CARD_ENTRY_COUNT = 3;

const openAtom = Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel("whats-new:open"));

export function openWhatsNew(): void {
  appAtomRegistry.set(openAtom, true);
}

/** Hosted once at the root, so the welcome card, Settings and Cmd-K can open it. */
export function WhatsNewDialogHost() {
  const open = useAtomValue(openAtom);
  if (!open) return null;
  return (
    <Dialog open onOpenChange={(next) => appAtomRegistry.set(openAtom, next)}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>What's new in Tonicode</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <WhatsNewList entries={entries} showDate />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/** Shown on the new-thread screen until closed, and again once a newer change ships. */
export function WhatsNewCard() {
  const gt = useGT();
  const [dismissedHash, setDismissedHash] = useLocalStorage(DISMISSED_KEY, "", Schema.String);
  const newest = entries[0];
  if (newest === undefined || newest.hash === dismissedHash) return null;
  return (
    <section
      aria-label={gt`What's new`}
      className="rounded-xl border bg-card px-3 py-2 text-card-foreground"
    >
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-xs font-medium text-muted-foreground">
          <T>What's new</T>
        </h2>
        <Button size="xs" variant="ghost" onClick={openWhatsNew}>
          <T>See all</T>
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Hide What's new`}
          onClick={() => setDismissedHash(newest.hash)}
        >
          <XIcon />
        </Button>
      </div>
      <WhatsNewList entries={entries.slice(0, CARD_ENTRY_COUNT)} showDate={false} />
    </section>
  );
}

function WhatsNewList(props: {
  readonly entries: ReadonlyArray<WhatsNewEntry>;
  readonly showDate: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  return (
    <ul className="space-y-1.5">
      {props.entries.map((entry) => (
        <li key={entry.hash} className="flex items-baseline gap-2 text-sm">
          <Badge size="sm" variant={entry.kind === "feat" ? "info" : "success"}>
            {entry.kind === "feat"
              ? gt({ context: "tag on an added feature" })`New`
              : gt({ context: "tag on a bug fix" })`Fixed`}
          </Badge>
          <span className="min-w-0 flex-1">{entry.title}</span>
          {props.showDate ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {dateFormat.format(new Date(entry.date))}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
