import { FetchHttpClient } from "effect/http";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  PluginManifest,
  type PluginPreviewInput,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { McpSchema, McpServer } from "effect/ai";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import * as ServerBrowser from "../preview/ServerBrowser.ts";
import { ServerBrowserContexts } from "../preview/ServerBrowserContexts.ts";
import * as PluginHost from "./PluginHost.ts";
import * as PluginPreview from "./PluginPreview.ts";
import * as PluginStorage from "./PluginStorage.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const decodeManifestJson = Schema.decodeEffect(Schema.fromJsonString(PluginManifest));

const threadId = ThreadId.make("plugin-preview-test");
const input = {
  pluginId: "hello",
  viewId: "greeting",
  placement: "side-panel",
  width: 360,
  height: 720,
} satisfies PluginPreviewInput;

const scope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("plugin-preview-test"),
  requestNamespace: "plugin-preview-test",
  thread: {
    threadId,
    providerSessionId: "plugin-preview-test",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "plugin-preview-test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "plugin-preview-test", version: "1" },
  },
  getClient: Effect.die("Unexpected MCP client request"),
});

const installFixture = Effect.fn("PluginPreviewTest.installFixture")(function* (id: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { pluginsDir } = yield* ServerConfig.ServerConfig;
  const dir = path.join(pluginsDir, id);
  yield* fs.copy(path.join(import.meta.dirname, "../../test/fixtures/plugins/hello"), dir);
  const manifestPath = path.join(dir, "plugin.json");
  const manifest = yield* fs.readFileString(manifestPath);
  yield* fs.writeFileString(manifestPath, manifest.replace('"id": "hello"', `"id": "${id}"`));
  return dir;
});

const call = Effect.fn("PluginPreviewTest.call")(function* (
  arguments_: Partial<PluginPreviewInput>,
) {
  const server = yield* McpServer.McpServer;
  const result = yield* server
    .callTool({
      name: "plugin_preview",
      arguments: { ...input, ...arguments_ },
    })
    .pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
      Effect.provideService(McpSchema.McpServerClient, client),
    );
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  expect(result.content.map((part) => part.type)).toEqual(["text"]);
  const block = result.content[0];
  if (block?.type !== "text") return yield* Effect.die("Expected a text report");
  const value: unknown = JSON.parse(block.text);
  expect(value).toMatchObject({ report: expect.any(String) });
  return { result, report: (value as { readonly report: string }).report };
});

const testLayer = McpHttpServer.layerPluginToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
  Layer.provide(PluginPreview.layer),
  Layer.provideMerge(PluginHost.layer),
  Layer.provideMerge(PluginStorage.layer),
  Layer.provideMerge(ServerSecretStore.layer.pipe(Layer.provide(NodeCrypto.layer))),
  Layer.provideMerge(FetchHttpClient.layer),
  Layer.provideMerge(ServerSettings.layerTest({})),
);

it.live("reports an undeclared placement and a missing view file through MCP", () =>
  Effect.gen(function* () {
    const plugin = yield* installFixture("hello");
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const wrongPlacement = yield* call({ placement: "page" });
    expect(wrongPlacement.report).toContain("Available placements: side-panel, chat.");

    yield* fs.remove(path.join(plugin, "views", "Greeting.tsx"));
    const missingView = yield* call({});
    expect(missingView.report).toContain("Accessibility snapshot\nUnavailable.");
    expect(missingView.report).toContain("View errors\n- hello: Plugin build failed");
    expect(missingView.report).toMatch(/views[\\/]+Greeting\.tsx/);
  }).pipe(
    Effect.provide(
      testLayer.pipe(
        Layer.provide(Layer.mock(ServerBrowser.ServerBrowser)({})),
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "plugin-preview-test-" }),
        ),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);

const chromeExecutable = process.env.T3_PLUGIN_PREVIEW_CHROME;

const chromeLayer = Layer.unwrap(
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const platform = yield* HostProcess.Platform;
    const contexts = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new ServerBrowserContexts({
            profilesDir: stateDir,
            chrome: { version: PreviewBrowser.VERSION, platform },
            executable: () => Promise.resolve(chromeExecutable ?? ""),
          }),
      ),
      (contexts) => Effect.promise(() => contexts.close()),
    );
    return Layer.mock(ServerBrowser.ServerBrowser)({
      scratchPage: (viewport) =>
        Effect.acquireRelease(
          Effect.tryPromise({
            try: () => contexts.scratchPage({ viewport, serviceWorkers: "block" }),
            catch: (cause) => new ServerBrowser.ServerBrowserLaunchError({ cause }),
          }),
          (page) => Effect.promise(() => page.context().close()),
        ).pipe(Effect.tapError((error) => Effect.logError(error.cause))),
    });
  }),
);

it.live.skipIf(!chromeExecutable)("renders both plugin fixtures through MCP in Chrome", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    yield* installFixture("hello");
    const broken = yield* installFixture("broken-hello");
    yield* fs.writeFileString(
      path.join(broken, "views", "Greeting.tsx"),
      `
      import { useEffect, useState } from "react";
      export default function Greeting({ call }) {
        const [failed, setFailed] = useState(false);
        useEffect(() => {
          console.error("Greeting could not load");
          call("missingMethod").catch(() => setFailed(true));
        }, [call]);
        if (failed) throw new Error("Broken greeting component");
        return <p>Loading…</p>;
      }
    `,
    );

    const hello = yield* call({});
    expect(hello.report).toContain("Hello, Tonicode, from hello's server code.");
    expect(hello.report).toContain("View errors\nNone.");
    expect(hello.report).toContain("Failed data calls\nNone.");

    const failure = yield* call({ pluginId: "broken-hello" });
    expect(failure.report).toContain("Broken greeting component");
    expect(failure.report).toContain("Greeting could not load");
    expect(failure.report).toContain("missingMethod: broken-hello: Plugin server code failed");
    expect(failure.report).toContain('no method "missingMethod"');

    const host = yield* PluginHost.PluginHost;
    const draft = yield* host.createDraft(threadId, "hello");
    const draftManifestPath = path.join(draft.folder, "plugin.json");
    const draftManifest = yield* decodeManifestJson(yield* fs.readFileString(draftManifestPath));
    yield* fs.copy(
      path.join(import.meta.dirname, "../../bundled-plugins/kawa/brand"),
      path.join(draft.folder, "brand"),
    );
    yield* fs.writeFileString(
      draftManifestPath,
      JSON.stringify({
        ...draftManifest,
        brand: {
          name: "River preview",
          logo: "brand/logo.svg",
          theme: "brand/theme.json",
          fonts: [{ family: "Zen Maru Gothic", file: "brand/ZenMaruGothic-Latin-Regular.woff2" }],
        },
      }),
    );
    yield* fs.writeFileString(
      path.join(draft.folder, "views", "Greeting.tsx"),
      `
      import { useRefresh, useChannel, useLayout } from "tonicode";
      export default function Greeting({ call }) {
        const { value, error } = useRefresh(() => call("greet", { name: "Tonicode" }), 30000);
        const channel = useChannel("status");
        const layout = useLayout();
        return <p>{error ?? value?.message ?? "Loading…"} {String(channel)} {layout.focusPart("t1").reason}</p>;
      }
      `,
    );
    yield* host.reload(draft.pluginId);
    const branded = yield* call({ pluginId: draft.pluginId });
    expect(branded.report).toContain("River preview");
    expect(branded.report).toContain(`Hello, Tonicode, from ${draft.pluginId}'s server code.`);
    expect(branded.report).toContain("preview-unavailable");
    expect(branded.report).toContain("View errors\nNone.");
    expect((yield* host.list()).find((plugin) => plugin.id === "hello")?.brand).toBeUndefined();

    for (const { result, report } of [hello, failure]) {
      const image = htmlRenderFromToolItem({
        toolName: "mcp__t3-code__plugin_preview",
        output: result,
      });
      expect(image?.height).toBe(720);
      const html = yield* fs.readFileString(
        path.join(attachmentsDir, `${image?.attachmentId}.html`),
      );
      const encoded = /data:image\/png;base64,([^"]+)/.exec(html)?.[1];
      const png = Buffer.from(encoded ?? "", "base64");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([360, 720]);
      expect(JSON.stringify(result)).not.toContain("data:image");
      process.stdout.write(`\n${report}\n`);
    }
  }).pipe(
    Effect.provide(
      testLayer.pipe(
        Layer.provide(chromeLayer),
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "plugin-preview-chrome-" }),
        ),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);
