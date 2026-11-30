import * as NodeOS from "node:os";

import {
  CONNECTOR_DEFINITION_FILE_NAME,
  ConnectorCredential,
  ConnectorDefinitionFromJson,
  ConnectorError,
  type ConnectorConnectInput,
  type ConnectorDefinition,
  type ConnectorInfo,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";

/** What plugin server code passes to `api.connectors.fetch(id, path, init)`. */
export interface ConnectorFetchRequest {
  readonly path: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface ConnectorFetchResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export class Connectors extends Context.Service<
  Connectors,
  {
    /** Connector folders in `connectorsDir`, each with its definition or why it cannot load. */
    readonly list: () => Effect.Effect<ReadonlyArray<ConnectorInfo>>;
    /** The list now and again after each connect, disconnect or expired sign-in. */
    readonly changes: Stream.Stream<ReadonlyArray<ConnectorInfo>>;
    readonly connect: (input: ConnectorConnectInput) => Effect.Effect<void, ConnectorError>;
    readonly disconnect: (connectorId: string) => Effect.Effect<void, ConnectorError>;
    /** "Add it": copies a plugin's `connector.json` and `SKILL.md` in; one already here is kept. */
    readonly add: (
      connectorId: string,
      sourceFolder: string,
    ) => Effect.Effect<void, ConnectorError>;
    /**
     * Calls the connector's API with the user's credential added. Fails with text that never
     * contains the credential; the caller only ever sees the response.
     */
    readonly fetch: (
      connectorId: string,
      request: ConnectorFetchRequest,
    ) => Effect.Effect<ConnectorFetchResponse, string>;
  }
>()("t3/plugins/Connectors") {}

const decodeDefinition = Schema.decodeEffect(ConnectorDefinitionFromJson);
const CredentialJson = Schema.fromJsonString(ConnectorCredential);
const decodeCredential = Schema.decodeEffect(CredentialJson);
const encodeCredential = Schema.encodeEffect(CredentialJson);

// Below a plugin call's 10 s limit, so a slow API fails the fetch instead of stopping the worker.
const FETCH_TIMEOUT = Duration.seconds(8);
const RESPONSE_MAX_BYTES = 10 * 1024 * 1024;
// Never handed to plugin code: they would leak or replace the session the credential opened.
const HIDDEN_RESPONSE_HEADERS = new Set(["set-cookie", "set-cookie2", "www-authenticate"]);

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
const isHttpMethod = (method: string): method is (typeof HTTP_METHODS)[number] =>
  (HTTP_METHODS as ReadonlyArray<string>).includes(method);

const isConnectorFolderName = (id: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
const connectorSecretName = (id: string) => `connector-${id}`;

/**
 * The request URL for `path` under `baseUrl`, or undefined when it would leave the API: another
 * origin, or a path outside the base path, would receive the user's credential.
 */
export const connectorRequestUrl = (baseUrl: string, path: string): URL | undefined => {
  let base: URL;
  let url: URL;
  try {
    base = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
    url = new URL(path.replace(/^\/+/, ""), base);
  } catch {
    return undefined;
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") return undefined;
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return undefined;
  return url;
};

/** The header Tonicode adds for the credential; plugin headers of the same name are replaced. */
export const connectorAuthHeader = (
  definition: ConnectorDefinition,
  credential: ConnectorCredential,
): readonly [string, string] | undefined => {
  const { auth } = definition;
  if (auth.type === "token" && credential.type === "token") {
    return [auth.header, `${auth.prefix ?? ""}${credential.token}`];
  }
  if (auth.type === "basic" && credential.type === "basic") {
    const pair = Buffer.from(`${credential.username}:${credential.password}`).toString("base64");
    return ["Authorization", `Basic ${pair}`];
  }
  if (auth.type === "browser" && credential.type === "browser") {
    return ["Cookie", credential.cookie];
  }
  return undefined;
};

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const http = yield* HttpClient.HttpClient;
  const changed = yield* PubSub.sliding<void>(1);
  // A browser session the API rejected; shown as "Sign in again" until the user reconnects.
  const expired = new Set<string>();

  const folder = (id: string) => path.join(config.connectorsDir, id);

  const loadDefinition = Effect.fn("Connectors.loadDefinition")(function* (connectorId: string) {
    if (!isConnectorFolderName(connectorId)) {
      return yield* new ConnectorError({ connectorId, reason: "not-found" });
    }
    const raw = yield* fs
      .readFileString(path.join(folder(connectorId), CONNECTOR_DEFINITION_FILE_NAME))
      .pipe(Effect.mapError(() => new ConnectorError({ connectorId, reason: "not-found" })));
    const definition = yield* decodeDefinition(raw).pipe(
      Effect.mapError(
        (error) =>
          new ConnectorError({
            connectorId,
            reason: "invalid-definition",
            detail: error.message.slice(0, 2_000),
          }),
      ),
    );
    if (definition.id !== connectorId) {
      return yield* new ConnectorError({
        connectorId,
        reason: "invalid-definition",
        detail: `id: "${definition.id}" must equal the folder name "${connectorId}"`,
      });
    }
    return definition;
  });

  const readCredential = (connectorId: string) =>
    secrets.get(connectorSecretName(connectorId)).pipe(
      Effect.flatMap((bytes) =>
        Option.isNone(bytes)
          ? Effect.undefined
          : decodeCredential(new TextDecoder().decode(bytes.value)),
      ),
      // An unreadable or malformed secret counts as not connected; never surface its contents.
      Effect.orElseSucceed(() => undefined),
    );

  const list = Effect.fn("Connectors.list")(function* () {
    const names = yield* fs
      .readDirectory(config.connectorsDir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    return yield* Effect.forEach(
      names.filter(isConnectorFolderName).toSorted(),
      (id) =>
        Effect.gen(function* () {
          const definition = yield* loadDefinition(id).pipe(Effect.result);
          const credential = yield* readCredential(id);
          const hasSkill = yield* fs
            .exists(path.join(folder(id), "SKILL.md"))
            .pipe(Effect.orElseSucceed(() => false));
          const connected =
            definition._tag === "Success" &&
            credential !== undefined &&
            connectorAuthHeader(definition.success, credential) !== undefined;
          return {
            id,
            connected,
            hasSkill,
            ...(connected && expired.has(id) ? { expired: true } : {}),
            ...(definition._tag === "Success"
              ? { definition: definition.success }
              : definition.failure.reason === "not-found"
                ? { error: `${CONNECTOR_DEFINITION_FILE_NAME} is missing` }
                : { error: definition.failure.message }),
          } satisfies ConnectorInfo;
        }),
      { concurrency: 4 },
    );
  });

  const changes = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changed);
      return Stream.concat(Stream.make(undefined), Stream.fromSubscription(subscription)).pipe(
        Stream.mapEffect(() => list()),
      );
    }),
  ).pipe(Stream.scoped);

  // shortcut: installs into the default Claude config dir; follow the Claude instance's
  // configured home (ClaudeSkillSettings.resolve) if users run Claude with another one.
  const installSkill = Effect.fn("Connectors.installSkill")(function* (connectorId: string) {
    const source = path.join(folder(connectorId), "SKILL.md");
    if (!(yield* fs.exists(source))) return;
    const claudeDir = yield* Config.String("CLAUDE_CONFIG_DIR").pipe(
      Config.withDefault(path.join(NodeOS.homedir(), ".claude")),
    );
    const target = path.join(claudeDir, "skills", connectorSecretName(connectorId));
    yield* fs.makeDirectory(target, { recursive: true });
    yield* fs.copyFile(source, path.join(target, "SKILL.md"));
  });

  const connect = Effect.fn("Connectors.connect")(function* (input: ConnectorConnectInput) {
    const { connectorId, credential } = input;
    const definition = yield* loadDefinition(connectorId);
    if (connectorAuthHeader(definition, credential) === undefined) {
      return yield* new ConnectorError({ connectorId, reason: "wrong-credential-type" });
    }
    const text = yield* encodeCredential(credential).pipe(
      Effect.mapError(() => new ConnectorError({ connectorId, reason: "write-failed" })),
    );
    yield* secrets
      .set(connectorSecretName(connectorId), new TextEncoder().encode(text))
      .pipe(Effect.mapError(() => new ConnectorError({ connectorId, reason: "write-failed" })));
    expired.delete(connectorId);
    yield* installSkill(connectorId).pipe(
      Effect.catch((error) => Effect.logWarning("connector skill was not installed", error)),
    );
    PubSub.publishUnsafe(changed, undefined);
  });

  const disconnect = Effect.fn("Connectors.disconnect")(function* (connectorId: string) {
    if (!isConnectorFolderName(connectorId)) {
      return yield* new ConnectorError({ connectorId, reason: "not-found" });
    }
    yield* secrets
      .remove(connectorSecretName(connectorId))
      .pipe(Effect.mapError(() => new ConnectorError({ connectorId, reason: "write-failed" })));
    expired.delete(connectorId);
    PubSub.publishUnsafe(changed, undefined);
  });

  const fetch = Effect.fn("Connectors.fetch")(function* (
    connectorId: string,
    request: ConnectorFetchRequest,
  ) {
    const definition = yield* loadDefinition(connectorId).pipe(
      Effect.mapError((error) => error.message),
    );
    const credential = yield* readCredential(connectorId);
    const auth = credential && connectorAuthHeader(definition, credential);
    if (!auth) return yield* Effect.fail(`${connectorId}: not connected`);
    const url = connectorRequestUrl(definition.baseUrl, request.path);
    if (!url) {
      return yield* Effect.fail(`${connectorId}: ${request.path} is outside ${definition.baseUrl}`);
    }
    const headers = Object.fromEntries(
      Object.entries(request.headers ?? {}).filter(
        ([name]) => name.toLowerCase() !== auth[0].toLowerCase(),
      ),
    );
    const method = (request.method ?? "GET").toUpperCase();
    if (!isHttpMethod(method))
      return yield* Effect.fail(`${connectorId}: unsupported method ${method}`);
    let outgoing = HttpClientRequest.make(method)(url).pipe(
      HttpClientRequest.setHeaders({ ...headers, [auth[0]]: auth[1] }),
    );
    if (request.body !== undefined) {
      outgoing = HttpClientRequest.bodyText(
        outgoing,
        request.body,
        headers["content-type"] ?? headers["Content-Type"],
      );
    }
    const response = yield* http.execute(outgoing).pipe(
      Effect.timeout(FETCH_TIMEOUT),
      // Transport errors can echo request details; report only where and what kind.
      Effect.mapError((error) => `${connectorId}: request to ${url.origin} failed (${error._tag})`),
    );
    const body = yield* response.text.pipe(
      Effect.mapError(() => `${connectorId}: could not read the response`),
    );
    if (body.length > RESPONSE_MAX_BYTES) {
      return yield* Effect.fail(`${connectorId}: response is larger than 10 MB`);
    }
    if (
      definition.auth.type === "browser" &&
      (response.status === 401 || response.status === 403)
    ) {
      if (!expired.has(connectorId)) {
        expired.add(connectorId);
        PubSub.publishUnsafe(changed, undefined);
      }
    }
    return {
      status: response.status,
      headers: Object.fromEntries(
        Object.entries(response.headers).filter(
          ([name]) => !HIDDEN_RESPONSE_HEADERS.has(name.toLowerCase()),
        ),
      ),
      body,
    } satisfies ConnectorFetchResponse;
  });

  const add = Effect.fn("Connectors.add")(function* (connectorId: string, sourceFolder: string) {
    if (!isConnectorFolderName(connectorId)) {
      return yield* new ConnectorError({ connectorId, reason: "not-found" });
    }
    const raw = yield* fs
      .readFileString(path.join(sourceFolder, CONNECTOR_DEFINITION_FILE_NAME))
      .pipe(Effect.mapError(() => new ConnectorError({ connectorId, reason: "not-found" })));
    const definition = yield* decodeDefinition(raw).pipe(
      Effect.mapError(
        (error) =>
          new ConnectorError({
            connectorId,
            reason: "invalid-definition",
            detail: error.message.slice(0, 2_000),
          }),
      ),
    );
    if (definition.id !== connectorId) {
      return yield* new ConnectorError({ connectorId, reason: "invalid-definition" });
    }
    if (yield* fs.exists(folder(connectorId)).pipe(Effect.orElseSucceed(() => false))) return;
    const skill = path.join(sourceFolder, "SKILL.md");
    yield* fs.makeDirectory(folder(connectorId), { recursive: true }).pipe(
      Effect.andThen(
        fs.writeFileString(path.join(folder(connectorId), CONNECTOR_DEFINITION_FILE_NAME), raw),
      ),
      Effect.andThen(
        fs
          .exists(skill)
          .pipe(
            Effect.flatMap((exists) =>
              exists ? fs.copyFile(skill, path.join(folder(connectorId), "SKILL.md")) : Effect.void,
            ),
          ),
      ),
      Effect.mapError(
        (cause) =>
          new ConnectorError({ connectorId, reason: "write-failed", detail: String(cause) }),
      ),
    );
    PubSub.publishUnsafe(changed, undefined);
  });

  return Connectors.of({ list, changes, connect, disconnect, add, fetch });
});

export const layer = Layer.effect(Connectors, make);
