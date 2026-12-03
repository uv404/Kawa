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
2. Branch from `origin/next` and merge the tag:
   ```sh
   git switch -c sync/<tag> origin/next
   git -c merge.renameLimit=20000 merge --no-ff <tag>
   ```
3. Resolve generated files by regenerating them, not by hand:
   - `pnpm-lock.yaml`: take upstream's (`git checkout --theirs pnpm-lock.yaml`), then `vp i` rewrites it.
   - i18n catalogs (`apps/{web,mobile,desktop}/src/i18n/translations/*.json`): take upstream's, then
     run `vp run i18n:generate` in `apps/web`, `apps/mobile` and `apps/desktop`. Fork strings come
     back from source; hand-written translations of fork strings have to be re-applied.
4. Resolve code conflicts. Keep both sides. Where upstream refactored code that a fork hook point
   sits in, move the hook point onto the new shape instead of restoring the old code.
5. Verify, one heavy command at a time (this WSL box runs out of memory with concurrent checks):
   ```sh
   vp i
   vp run typecheck
   vp test run <test files of every conflicted area>
   vp run check:changed
   ```
6. Commit the merge, push the branch, and open the app (`vp run dev`) for a smoke test: send a
   message with the Replay provider, open a plugin view, open Settings.
7. Merge the branch into `next` (fast-forward when possible), then build and transfer to the airgap
   with [06_airgap-transfer.md](06_airgap-transfer.md).

## Where conflicts happen

The first trial merge (`v0.1.14-nightly.20261203.5677` into `next`, 2,474 upstream commits)
conflicted in 65 files. 31 were generated (lockfile and i18n catalogs). The rest centered on the
areas the fork touches most: workflows (`apps/server/src/workflows`), settings and keybindings,
the right panel (`rightPanelStore.ts`, `RightPanelTabs.tsx`), and MCP wiring (`McpHttpServer.ts`,
`ws.ts`). New fork work in those areas should keep its hook points especially small.

## CI

GitHub Actions are disabled on `uv404/tonicode`: upstream workflows need upstream secrets. Verify
locally as above. Re-enable a workflow only when it needs no upstream secrets.
