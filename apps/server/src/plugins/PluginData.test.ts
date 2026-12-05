import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  IssueListEntry,
  type IssueListInput,
  OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  PullRequestListEntry,
  type PullRequestListInput,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as IssueService from "../issue/IssueService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Connectors from "./Connectors.ts";
import * as PluginData from "./PluginData.ts";
import * as PluginHost from "./PluginHost.ts";
import * as PluginStorage from "./PluginStorage.ts";

const issue = Schema.decodeSync(IssueListEntry)({
  tracker: "gitlab",
  host: "gitlab.corp",
  scope: "tools/app",
  key: "7",
  displayKey: "#7",
  title: "Quota page is slow",
  url: "https://gitlab.corp/tools/app/-/issues/7",
  author: null,
  state: { category: "open", name: "opened" },
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
  closedAt: null,
  assignees: [],
  labels: [],
  commentCount: 0,
  projectId: "project-1",
  projectTitle: "App",
});
const mergeRequest = Schema.decodeSync(PullRequestListEntry)({
  provider: "gitlab",
  host: "gitlab.corp",
  projectId: "project-1",
  projectTitle: "App",
  repository: "tools/app",
  number: 12,
  title: "Cache quota lookups",
  url: "https://gitlab.corp/tools/app/-/merge_requests/12",
  author: null,
  headBranch: "cache",
  baseBranch: "main",
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  additions: 0,
  deletions: 0,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
  viewerReviewRequested: false,
  labels: [],
});

const NOW = DateTime.makeUnsafe("2026-11-01T00:00:00.000Z");
const shell = (id: string, status: OrchestrationV2ThreadShell["status"]) =>
  ({
    id: ThreadId.make(id),
    projectId: ProjectId.make("project-1"),
    title: id,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test-model" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    deletedAt: null,
    branch: null,
    status,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    latestRunId: null,
    latestUserMessageAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
  }) satisfies OrchestrationV2ThreadShell;

const seen: { issues?: IssueListInput; pullRequests?: PullRequestListInput } = {};

// Only the read methods plugins reach; anything else would throw, which is the read-only check.
const layerData = Layer.mergeAll(
  Layer.mock(IssueService.IssueService)({
    list: (input) =>
      Effect.sync(() => {
        seen.issues = input;
        return {
          viewers: {},
          trackers: [],
          entries: [issue],
          errors: [],
          nextCursors: {},
        };
      }),
  }),
  Layer.mock(PullRequestService.PullRequestService)({
    list: (input) =>
      Effect.sync(() => {
        seen.pullRequests = input;
        return {
          viewers: {},
          providers: [],
          entries: [mergeRequest],
          errors: [],
          truncated: false,
          nextCursors: {},
        };
      }),
  }),
  Layer.mock(ProjectService.ProjectService)({}),
  Layer.mock(ThreadManagementService.ThreadManagementService)({
    getShellSnapshot: () =>
      Effect.succeed({
        schemaVersion: 1,
        snapshotSequence: 0,
        threads: [shell("swimming", "running"), shell("resting", "idle")],
        archivedThreads: [shell("reeds", "failed")],
      }),
  }),
);

const layerTest = PluginData.layer.pipe(
  Layer.provideMerge(
    Layer.effect(PluginHost.PluginHost, PluginHost.make({ callTimeout: Duration.seconds(5) })),
  ),
  Layer.provide(layerData),
  Layer.provideMerge(
    Connectors.layer.pipe(
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(FetchHttpClient.layer),
    ),
  ),
  Layer.provideMerge(PluginStorage.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-plugin-data-test-" })),
  Layer.provideMerge(ServerSettings.layerTest({})),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.live(
  "the GitLab activity fixture reads issues and merge requests with no credential setup",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { pluginsDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(pluginsDir, { recursive: true });
      yield* fs.copy(
        path.join(import.meta.dirname, "../../test/fixtures/plugins/gitlab-activity"),
        path.join(pluginsDir, "gitlab-activity"),
      );
      const host = yield* PluginHost.PluginHost;

      expect(yield* host.call({ pluginId: "gitlab-activity", method: "activity" })).toEqual({
        mergeRequests: [{ title: mergeRequest.title, url: mergeRequest.url }],
        issues: [{ title: issue.title, url: issue.url }],
      });
      expect(seen.issues).toMatchObject({ state: "open", limit: 20 });
      expect(seen.pullRequests).toMatchObject({ state: "open", limit: 20 });
    }).pipe(Effect.provide(layerTest)),
);

it.live("rejects invalid input and anything that is not a read", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { pluginsDir } = yield* ServerConfig.ServerConfig;
    const folder = path.join(pluginsDir, "prober");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(
      path.join(folder, "plugin.json"),
      JSON.stringify({
        id: "prober",
        name: "prober",
        description: "",
        version: "1.0.0",
        server: "server.ts",
      }),
    );
    yield* fs.writeFileString(
      path.join(folder, "server.ts"),
      `export default (api) => ({
        badInput: () => api.tonicode.issues({ state: "sideways" }),
        keys: () => Object.keys(api.tonicode),
      });`,
    );
    const host = yield* PluginHost.PluginHost;
    const error = yield* host
      .call({ pluginId: "prober", method: "badInput" })
      .pipe(Effect.asVoid, Effect.flip);
    expect(error.message).toContain("tonicode.issues");
    expect(yield* host.call({ pluginId: "prober", method: "keys" })).toEqual([
      "projects",
      "threads",
      "issues",
      "pullRequests",
    ]);
  }).pipe(Effect.provide(layerTest)),
);

it.live("thread summaries carry each thread's status, so a widget can count running agents", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { pluginsDir } = yield* ServerConfig.ServerConfig;
    const folder = path.join(pluginsDir, "pond");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(
      path.join(folder, "plugin.json"),
      JSON.stringify({
        id: "pond",
        name: "pond",
        description: "",
        version: "1.0.0",
        server: "server.ts",
      }),
    );
    yield* fs.writeFileString(
      path.join(folder, "server.ts"),
      `export default (api) => ({ threads: () => api.tonicode.threads() });`,
    );
    const host = yield* PluginHost.PluginHost;
    expect(yield* host.call({ pluginId: "pond", method: "threads" })).toEqual([
      expect.objectContaining({ id: "swimming", status: "running", archived: false }),
      expect.objectContaining({ id: "resting", status: "idle", archived: false }),
      expect.objectContaining({ id: "reeds", status: "failed", archived: true }),
    ]);
  }).pipe(Effect.provide(layerTest)),
);
