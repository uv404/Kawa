# Upstream sync

How Tonicode takes a newer T3 Code nightly. `origin` is `uv404/tonicode`; `upstream` is
`pingdotgg/t3code`.

## Rule for fork work

New fork code goes in new files and folders. Edits to upstream files stay at a few small hook
points (a registration line, a flag check, one slot). Every edit inside an upstream file is a
future merge conflict.

## Merge a nightly

Do it on a branch, never straight on `next` or `main`, and only while no other agent lane is
merging into `next`.

1. Fetch and choose the tag:
   ```sh
   git fetch origin && git fetch upstream --tags
   git tag -l 'v*-nightly.*' --sort=-creatordate | head -1
   ```
2. Branch from `origin/next` and merge the tag (a branch cut earlier merges `origin/next` first):
   ```sh
   git switch -c sync/<tag> origin/next
   git -c merge.renameLimit=20000 merge --no-ff <tag>
   ```
3. Resolve generated files by regenerating them, not by hand:
   - `pnpm-lock.yaml`: take upstream's (`git checkout --theirs pnpm-lock.yaml`), then `vp i` rewrites it.
   - i18n catalogs (`apps/{web,mobile,desktop}/src/i18n/translations/*.json`): first save the fork's
     side (`git show :2:<path>`) somewhere outside the worktree, then take upstream's and run
     `vp run i18n:generate` in `apps/web`, `apps/mobile` and `apps/desktop`. Fork strings come back
     from source, as English. Catalog keys are hashes, so re-apply the fork's hand-written
     translations by matching the English text in the saved files, then `vp fmt` the catalogs and
     check with `vp run i18n:check`.
   - Read the `gt generate` output. A warning such as "Skipped a string call" means a fork string
     was dropped from the catalogs: upstream's GT only extracts tagged templates (`` gt`Save` ``,
     `` gt`Hi ${{ name }}` ``, `` gt({ context: "…" })`Open` ``, and `plural`/`part` for counts).
     Convert those call sites and generate again until it warns about nothing.
4. Resolve code conflicts. Keep both sides. Where upstream refactored code that a fork hook point
   sits in, move the hook point onto the new shape instead of restoring the old code. Also expect:
   - A fork export in `packages/contracts` that clashes with a new upstream name (TS2308): rename
     the fork's.
   - `apps/server/src/provider/agentContextBudget.json`: take either side, run
     `AgentContextBudget.test.ts`, and write the values it measures.
5. Verify, one heavy command at a time (this WSL box runs out of memory with concurrent checks):
   ```sh
   vp i
   vp run typecheck
   vp test run <test files of every conflicted area>
   VP_NODE_VERSION="$(node -p 'require("./package.json").engines.node')" vp run --filter t3 build:exe
   vp run check:changed <tag> --concurrency 1
   ```
   Build the executable before landing: its import guard catches file-backed dependency loading
   failures that source tests and the dev server cannot. Pin `VP_NODE_VERSION` for nested package
   commands too; the server package's broader Node range can otherwise select a different runtime.
   Against the tag, `check:changed` covers every fork change on top of the new upstream code.
   `vp run typecheck` can show a misleading error far from the cause. Run
   `../../node_modules/.bin/effect-tsgo tsrs --noEmit` in that package to see every error. One
   trap: Effect's `pipe` takes at most 20 steps, so a fork `Layer.provide` added to a long upstream
   pipe breaks it; fold it into an existing `Layer.provide(Layer.mergeAll(…))`.
   Browser tests need the Playwright browser of upstream's Playwright version
   (`npx playwright install chromium-headless-shell`). When that version changes, the airgap bundle
   needs the new browser too.
6. Commit the merge, push the branch, and open the app (`vp run dev`) for a smoke test: send a
   message with the Replay provider, open a plugin view, open Settings.
7. Merge the branch into `next` (fast-forward when possible), then build and transfer to the airgap
   with [06_airgap-transfer.md](06_airgap-transfer.md).

## Where conflicts happen

Merging `v0.1.14-nightly.20261203.5677` (2,474 upstream commits) conflicted in 68 files: 31
generated (lockfile and i18n catalogs) and 37 code and doc files, most with one or two hunks. They
centered on the areas the fork touches most: workflows (`apps/server/src/workflows`), settings and
keybindings, the right panel (`rightPanelStore.ts`, `RightPanelTabs.tsx`), and MCP wiring
(`McpHttpServer.ts`, `ws.ts`). Upstream also rewrote user docs into short bullet lists, so fork
paragraphs in `docs/user` conflict; keep upstream's shape and add the fork's facts to it. New fork
work in these areas should keep its hook points especially small.

## CI

GitHub Actions are disabled on `uv404/tonicode`: upstream workflows need upstream secrets. Verify
locally as above. Re-enable a workflow only when it needs no upstream secrets.
