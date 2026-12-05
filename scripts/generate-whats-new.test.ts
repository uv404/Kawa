import { assert, it } from "@effect/vitest";

import { parseWhatsNew } from "./generate-whats-new.ts";

it("keeps user-facing feat and fix commits with clean titles", () => {
  const log = [
    "a1\x1f2026-12-05T10:00:00+02:00\x1ffeat(plugins): agents build plugins (#96)",
    "a2\x1f2026-12-05T09:00:00+02:00\x1ffix(web): plugin views load in project threads",
    "a3\x1f2026-12-05T08:00:00+02:00\x1ffix(build): budget for the Windows startup cache",
    "a4\x1f2026-12-05T07:00:00+02:00\x1ffix: typecheck errors from the merge",
    "a5\x1f2026-12-05T06:00:00+02:00\x1ffix(airgap): package script typechecks without server code",
    "a6\x1f2026-12-05T05:00:00+02:00\x1fdocs(plugins): record decisions",
    "a7\x1f2026-12-05T04:00:00+02:00\x1fchore(sync): merge T3 Code nightly",
    "a8\x1f2026-12-05T03:00:00+02:00\x1ffix(sync): adapt fork hooks to nightly APIs",
    "",
  ].join("\n");

  assert.deepStrictEqual(parseWhatsNew(log), [
    {
      hash: "a1",
      date: "2026-12-05T10:00:00+02:00",
      kind: "feat",
      scope: "plugins",
      title: "Agents build plugins",
    },
    {
      hash: "a2",
      date: "2026-12-05T09:00:00+02:00",
      kind: "fix",
      scope: "web",
      title: "Plugin views load in project threads",
    },
  ]);
});
