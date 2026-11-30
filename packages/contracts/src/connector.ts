import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const CONNECTOR_DEFINITION_FILE_NAME = "connector.json";

export const ConnectorId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'Expected a kebab-case id such as "confluence"',
  }),
);

/** How Tonicode adds the user's credential to each request. */
export const ConnectorAuth = Schema.Union([
  /** `header: prefix + token`, e.g. `Authorization: Bearer …` or `PRIVATE-TOKEN: …`. */
  Schema.Struct({
    type: Schema.Literal("token"),
    header: TrimmedNonEmptyString,
    prefix: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("basic") }),
  /** The user signs in at `loginUrl` in a browser and pastes the session's Cookie header. */
  Schema.Struct({ type: Schema.Literal("browser"), loginUrl: TrimmedNonEmptyString }),
]);
export type ConnectorAuth = typeof ConnectorAuth.Type;

/** `connectors/<id>/connector.json` for an HTTP API. */
export const ApiConnectorDefinition = Schema.Struct({
  id: ConnectorId,
  name: TrimmedNonEmptyString,
  type: Schema.Literal("api"),
  baseUrl: TrimmedNonEmptyString,
  auth: ConnectorAuth,
});
export type ApiConnectorDefinition = typeof ApiConnectorDefinition.Type;

export const ConnectorDefinition = ApiConnectorDefinition;
export type ConnectorDefinition = typeof ConnectorDefinition.Type;
export const ConnectorDefinitionFromJson = Schema.fromJsonString(ConnectorDefinition);

/** A connector folder as the server found it; never carries the credential. */
export const ConnectorInfo = Schema.Struct({
  id: Schema.String,
  definition: Schema.optional(ConnectorDefinition),
  error: Schema.optional(Schema.String),
  connected: Schema.Boolean,
  /** The folder has a `SKILL.md` with the agent's notes on the API. */
  hasSkill: Schema.Boolean,
  /** A `browser` session the API rejected: the user signs in again and pastes a fresh cookie. */
  expired: Schema.optional(Schema.Boolean),
});
export type ConnectorInfo = typeof ConnectorInfo.Type;

export const ConnectorCredential = Schema.Union([
  Schema.Struct({ type: Schema.Literal("token"), token: TrimmedNonEmptyString }),
  Schema.Struct({
    type: Schema.Literal("basic"),
    username: TrimmedNonEmptyString,
    password: Schema.String.check(Schema.isNonEmpty()),
  }),
  Schema.Struct({ type: Schema.Literal("browser"), cookie: TrimmedNonEmptyString }),
]);
export type ConnectorCredential = typeof ConnectorCredential.Type;

export const ConnectorConnectInput = Schema.Struct({
  connectorId: ConnectorId,
  credential: ConnectorCredential,
});
export type ConnectorConnectInput = typeof ConnectorConnectInput.Type;

/** Saves the user's credential for a connector, or deletes it with `null` (Disconnect). */
export const ConnectorSetInput = Schema.Struct({
  connectorId: ConnectorId,
  credential: Schema.NullOr(ConnectorCredential),
});
export type ConnectorSetInput = typeof ConnectorSetInput.Type;

export const ConnectorErrorReason = Schema.Literals([
  "not-found",
  "invalid-definition",
  "wrong-credential-type",
  "write-failed",
]);
export type ConnectorErrorReason = typeof ConnectorErrorReason.Type;

export class ConnectorError extends Schema.TaggedError<ConnectorError>()("ConnectorError", {
  connectorId: Schema.String,
  reason: ConnectorErrorReason,
  detail: Schema.optional(Schema.String),
}) {
  override get message(): string {
    const summary = {
      "not-found": "Connector not found",
      "invalid-definition": "Invalid connector.json",
      "wrong-credential-type": "The credential does not match the connector's auth type",
      "write-failed": "Could not save the credential",
    }[this.reason];
    return `${this.connectorId}: ${summary}${this.detail ? `: ${this.detail}` : ""}`;
  }
}
