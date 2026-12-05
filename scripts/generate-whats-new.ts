#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export interface WhatsNewEntry {
  readonly hash: string;
  readonly date: string;
  readonly kind: "feat" | "fix";
  readonly scope: string;
  readonly title: string;
}

const MAX_ENTRIES = 40;
const EXCLUDED_SCOPES = new Set(["build", "ci", "hooks", "sync", "test"]);
// Fork merges leave fixes that only make the build typecheck again.
const EXCLUDED_TITLE = /typecheck/i;
const SUBJECT = /^(feat|fix)\(([^)]+)\)!?: (.+?)(?: \(#\d+\))?$/;

/** Unscoped commits and maintenance scopes are not user-facing. */
export function toWhatsNewEntry(commit: {
  readonly hash: string;
  readonly date: string;
  readonly subject: string;
}): WhatsNewEntry | null {
  const [, kind, scope = "", title = ""] = SUBJECT.exec(commit.subject) ?? [];
  if (kind === undefined || EXCLUDED_SCOPES.has(scope) || EXCLUDED_TITLE.test(title)) return null;
  return {
    hash: commit.hash,
    date: commit.date,
    kind: kind === "feat" ? "feat" : "fix",
    scope,
    title: title.charAt(0).toUpperCase() + title.slice(1),
  };
}

/** `gitLog` is newest first, one `hash\x1fdate\x1fsubject` per line. */
export function parseWhatsNew(gitLog: string): ReadonlyArray<WhatsNewEntry> {
  return gitLog
    .split("\n")
    .flatMap((line) => {
      const [hash, date, subject] = line.split("\x1f");
      if (!hash || !date || !subject) return [];
      return toWhatsNewEntry({ hash, date, subject }) ?? [];
    })
    .slice(0, MAX_ENTRIES);
}

function formatWhatsNewJson(entries: ReadonlyArray<WhatsNewEntry>): string {
  return `${JSON.stringify(entries, null, 2)}\n`;
}

export class EmptyWhatsNewRangeError extends Schema.TaggedError<EmptyWhatsNewRangeError>()(
  "EmptyWhatsNewRangeError",
  { range: Schema.String },
) {
  override get message(): string {
    return `No What's new entries in ${this.range}; is the base fetched?`;
  }
}

const command = Command.make(
  "generate-whats-new",
  {
    base: Flag.String("base").pipe(
      Flag.withDefault("upstream/main"),
      Flag.withDescription("Upstream ref; commits not in it are Tonicode's own."),
    ),
  },
  ({ base }) =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const root = yield* path.fromFileUrl(new URL("..", import.meta.url));
      const range = `${base}..HEAD`;
      const log = yield* spawner.string(
        ChildProcess.make("git", ["log", "--no-merges", "--format=%h%x1f%cI%x1f%s", range], {
          cwd: root,
        }),
      );
      const entries = parseWhatsNew(log);
      // The spawner ignores exit codes, so a missing base shows up as an empty log.
      if (entries.length === 0) return yield* new EmptyWhatsNewRangeError({ range });
      const output = path.join(root, "apps/web/src/whatsNew.json");
      yield* fs.writeFileString(output, formatWhatsNewJson(entries));
      yield* Console.log(`Wrote ${entries.length} entries to ${path.relative(root, output)}`);
    }),
).pipe(Command.withDescription("Write the What's new list from Tonicode's own commits."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
