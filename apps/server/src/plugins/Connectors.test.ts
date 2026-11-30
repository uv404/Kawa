import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as Connectors from "./Connectors.ts";

interface SeenRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

const makeLayer = (seen: Array<SeenRequest>, status = 200) =>
  Connectors.layer.pipe(
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            seen.push({ url: request.url, headers: request.headers });
            return HttpClientResponse.fromWeb(
              request,
              new Response('{"ok":true}', {
                status,
                headers: { "content-type": "application/json", "set-cookie": "session=new" },
              }),
            );
          }),
        ),
      ),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-connectors-test-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const writeConnector = Effect.fn("writeConnector")(function* (
  id: string,
  definition: Record<string, unknown>,
  skill?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { connectorsDir } = yield* ServerConfig.ServerConfig;
  const folder = path.join(connectorsDir, id);
  yield* fs.makeDirectory(folder, { recursive: true });
  yield* fs.writeFileString(
    path.join(folder, "connector.json"),
    JSON.stringify({ id, name: id, type: "api", ...definition }),
  );
  if (skill !== undefined) yield* fs.writeFileString(path.join(folder, "SKILL.md"), skill);
});

describe("connectorRequestUrl", () => {
  it("keeps requests under the base URL", () => {
    const base = "https://wiki.corp/rest/api";
    expect(Connectors.connectorRequestUrl(base, "/content?limit=1")?.href).toBe(
      "https://wiki.corp/rest/api/content?limit=1",
    );
    expect(Connectors.connectorRequestUrl(base, "space")?.href).toBe(
      "https://wiki.corp/rest/api/space",
    );
    // Each of these would send the user's credential somewhere else.
    expect(Connectors.connectorRequestUrl(base, "https://evil.example/x")).toBeUndefined();
    // A protocol-relative path is read as a path under the base, never as another host.
    expect(Connectors.connectorRequestUrl(base, "//evil.example/x")?.origin).toBe(
      "https://wiki.corp",
    );
    expect(Connectors.connectorRequestUrl(base, "../../admin")).toBeUndefined();
    expect(Connectors.connectorRequestUrl("file:///etc", "passwd")).toBeUndefined();
  });
});

describe("connectorAuthHeader", () => {
  it("builds the header for each auth type and refuses a mismatched credential", () => {
    const definition = (auth: object) =>
      ({ id: "x", name: "x", type: "api", baseUrl: "https://x", auth }) as never;
    expect(
      Connectors.connectorAuthHeader(definition({ type: "token", header: "PRIVATE-TOKEN" }), {
        type: "token",
        token: "t",
      }),
    ).toEqual(["PRIVATE-TOKEN", "t"]);
    expect(
      Connectors.connectorAuthHeader(
        definition({ type: "token", header: "Authorization", prefix: "Bearer " }),
        { type: "token", token: "t" },
      ),
    ).toEqual(["Authorization", "Bearer t"]);
    expect(
      Connectors.connectorAuthHeader(definition({ type: "basic" }), {
        type: "basic",
        username: "me",
        password: "pw",
      }),
    ).toEqual(["Authorization", `Basic ${Buffer.from("me:pw").toString("base64")}`]);
    expect(
      Connectors.connectorAuthHeader(definition({ type: "browser", loginUrl: "https://x" }), {
        type: "browser",
        cookie: "s=1",
      }),
    ).toEqual(["Cookie", "s=1"]);
    expect(
      Connectors.connectorAuthHeader(definition({ type: "basic" }), { type: "token", token: "t" }),
    ).toBeUndefined();
  });
});

describe("Connectors", () => {
  it.live("connects, adds the credential to requests, and disconnects", () => {
    const seen: Array<SeenRequest> = [];
    return Effect.gen(function* () {
      yield* writeConnector("wiki", {
        baseUrl: "https://wiki.corp/rest/api",
        auth: { type: "token", header: "Authorization", prefix: "Bearer " },
      });
      const connectors = yield* Connectors.Connectors;
      expect(yield* connectors.list()).toMatchObject([{ id: "wiki", connected: false }]);
      expect(yield* Effect.flip(connectors.fetch("wiki", { path: "content" }))).toBe(
        "wiki: not connected",
      );

      yield* connectors.connect({
        connectorId: "wiki",
        credential: { type: "token", token: "secret-token" },
      });
      const [info] = yield* connectors.list();
      expect(info).toMatchObject({ id: "wiki", connected: true });
      expect(JSON.stringify(info)).not.toContain("secret-token");

      const response = yield* connectors.fetch("wiki", {
        path: "content",
        // A plugin cannot read or replace the credential by sending its own header.
        headers: { authorization: "Bearer plugin" },
      });
      expect(seen[0]?.url).toBe("https://wiki.corp/rest/api/content");
      expect(seen[0]?.headers.authorization).toBe("Bearer secret-token");
      expect(response.status).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ ok: true });
      expect(response.headers["set-cookie"]).toBeUndefined();

      const outside = yield* Effect.flip(
        connectors.fetch("wiki", { path: "https://evil.example/" }),
      );
      expect(outside).not.toContain("secret-token");
      expect(seen).toHaveLength(1);

      yield* connectors.disconnect("wiki");
      expect(yield* connectors.list()).toMatchObject([{ id: "wiki", connected: false }]);
      expect(yield* Effect.flip(connectors.fetch("wiki", { path: "content" }))).toBe(
        "wiki: not connected",
      );
    }).pipe(Effect.provide(makeLayer(seen)));
  });

  it.live("refuses a credential of another auth type and reports bad definitions", () =>
    Effect.gen(function* () {
      yield* writeConnector("basic-api", { baseUrl: "https://x", auth: { type: "basic" } });
      yield* writeConnector("broken", { baseUrl: "https://x", auth: { type: "oauth" } });
      const connectors = yield* Connectors.Connectors;
      const error = yield* Effect.flip(
        connectors.connect({ connectorId: "basic-api", credential: { type: "token", token: "t" } }),
      );
      expect(error.reason).toBe("wrong-credential-type");
      const list = yield* connectors.list();
      expect(list.find((info) => info.id === "broken")?.error).toContain("Invalid connector.json");
    }).pipe(Effect.provide(makeLayer([]))),
  );

  it.live("marks a browser session the API rejects as expired until reconnected", () =>
    Effect.gen(function* () {
      yield* writeConnector("sso", {
        baseUrl: "https://sso.corp",
        auth: { type: "browser", loginUrl: "https://sso.corp/login" },
      });
      const connectors = yield* Connectors.Connectors;
      yield* connectors.connect({
        connectorId: "sso",
        credential: { type: "browser", cookie: "JSESSIONID=1" },
      });
      const response = yield* connectors.fetch("sso", { path: "x" });
      expect(response.status).toBe(401);
      expect(yield* connectors.list()).toMatchObject([{ id: "sso", expired: true }]);
      yield* connectors.connect({
        connectorId: "sso",
        credential: { type: "browser", cookie: "JSESSIONID=2" },
      });
      expect((yield* connectors.list())[0]?.expired).toBeUndefined();
    }).pipe(Effect.provide(makeLayer([], 401))),
  );
});
