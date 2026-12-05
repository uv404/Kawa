import {
  IssueListInput,
  IssueListResult,
  OrchestrationV2ThreadShell,
  ProjectId,
  PullRequestListInput,
  PullRequestListResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as IssueService from "../issue/IssueService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as PluginHost from "./PluginHost.ts";

const ThreadsInput = Schema.Struct({ projectId: Schema.optionalKey(ProjectId) });
// Plugins list the first page; a default state keeps `api.tonicode.issues()` a one-liner.
const PluginIssueListInput = IssueListInput.mapFields((fields) => ({
  ...fields,
  state: fields.state.pipe(Schema.withDecodingDefaultKey(Effect.succeed("open" as const))),
}));
const PluginPullRequestListInput = PullRequestListInput.mapFields((fields) => ({
  ...fields,
  state: fields.state.pipe(Schema.withDecodingDefaultKey(Effect.succeed("open" as const))),
}));
const decodeThreadsInput = Schema.decodeUnknownEffect(ThreadsInput);
const decodeIssueListInput = Schema.decodeUnknownEffect(PluginIssueListInput);
const decodePullRequestListInput = Schema.decodeUnknownEffect(PluginPullRequestListInput);
const encodeThread = Schema.encodeEffect(OrchestrationV2ThreadShell);
const encodeIssues = Schema.encodeEffect(IssueListResult);
const encodePullRequests = Schema.encodeEffect(PullRequestListResult);

/** The thread fields a plugin needs to list and link threads; the rest stays in Tonicode. */
const threadSummary = (thread: typeof OrchestrationV2ThreadShell.Encoded, archived: boolean) => ({
  id: thread.id,
  projectId: thread.projectId,
  title: thread.title,
  branch: thread.branch,
  worktreePath: thread.worktreePath,
  status: thread.status,
  archived,
});

/**
 * `api.tonicode.*` for plugin server code: read-only lists of projects, threads, and the issues
 * and pull/merge requests from the built-in integrations, with the integrations' own sign-in.
 * Answers are JSON-encoded, since they cross into the worker by structured clone.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* PluginHost.PluginHost;
    const projects = yield* ProjectService.ProjectService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const issues = yield* IssueService.IssueService;
    const pullRequests = yield* PullRequestService.PullRequestService;
    const failed = (op: string) => (error: { readonly message: string }) =>
      `tonicode.${op}: ${error.message}`;

    yield* host.provideApi("tonicode", (op, args) => {
      switch (op) {
        case "projects":
          return projects.snapshot.pipe(
            Effect.map(({ projects }) =>
              projects.map((project) => ({
                id: project.id,
                title: project.title,
                workspaceRoot: project.workspaceRoot,
              })),
            ),
            Effect.mapError(failed(op)),
          );
        case "threads":
          return Effect.gen(function* () {
            const input = yield* decodeThreadsInput(args ?? {});
            const snapshot = yield* threads.getShellSnapshot(
              input.projectId === undefined ? {} : { projectId: input.projectId },
            );
            const encode = (list: typeof snapshot.threads, archived: boolean) =>
              Effect.forEach(list, (thread) =>
                encodeThread(thread).pipe(Effect.map((row) => threadSummary(row, archived))),
              );
            return [
              ...(yield* encode(snapshot.threads, false)),
              ...(yield* encode(snapshot.archivedThreads, true)),
            ];
          }).pipe(Effect.mapError(failed(op)));
        case "issues":
          return decodeIssueListInput(args ?? {}).pipe(
            Effect.flatMap((input) => issues.list(input)),
            Effect.flatMap(encodeIssues),
            Effect.mapError(failed(op)),
          );
        case "pullRequests":
          return decodePullRequestListInput(args ?? {}).pipe(
            Effect.flatMap((input) => pullRequests.list(input)),
            Effect.flatMap(encodePullRequests),
            Effect.mapError(failed(op)),
          );
        default:
          return Effect.fail(`Unknown plugin API "tonicode.${op}"`);
      }
    });
  }),
);
