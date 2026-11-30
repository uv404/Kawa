import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ConnectorCredential, ConnectorInfo, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon, PlugIcon } from "lucide-react";
import { useId, useState } from "react";

import { connectorEnvironment } from "~/state/connectors";
import { useAtomCommand } from "~/state/use-atom-command";

import { requestConfirmDialog } from "../../confirmDialog";
import { SecretInput } from "../settings/SecretInput";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

const connectorName = (connector: ConnectorInfo) => connector.definition?.name ?? connector.id;

/** Asks for the credential the connector's auth type needs; it goes to the server's secret store. */
function ConnectorConnectDialog({
  environmentId,
  connector,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly connector: ConnectorInfo;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const formId = useId();
  const connect = useAtomCommand(connectorEnvironment.set, {
    label: "connect connector",
    reportFailure: false,
  });
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const auth = connector.definition?.auth;
  if (!auth) return null;
  const name = connectorName(connector);
  const credential: ConnectorCredential | null =
    auth.type === "token"
      ? first.trim() === ""
        ? null
        : { type: "token", token: first.trim() }
      : auth.type === "basic"
        ? first.trim() === "" || second === ""
          ? null
          : { type: "basic", username: first.trim(), password: second }
        : first.trim() === ""
          ? null
          : { type: "browser", cookie: first.trim() };

  const save = async () => {
    if (!credential || busy) return;
    setBusy(true);
    setFailure(null);
    const result = await connect({
      environmentId,
      input: { connectorId: connector.id, credential },
    });
    setBusy(false);
    if (result._tag === "Success") onClose();
    else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setFailure(error instanceof Error ? error.message : gt("The request failed."));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>
              Connect <Var>{name}</Var>
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Saved in this machine's secret store. Plugins call the API through Tonicode and never
              see it.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset disabled={busy} className="contents">
              {auth.type === "basic" ? (
                <>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${formId}-user`}>
                      <T>Username</T>
                    </Label>
                    <Input
                      id={`${formId}-user`}
                      value={first}
                      autoComplete="off"
                      autoFocus
                      onChange={(event) => setFirst(event.target.value)}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${formId}-secret`}>
                      <T>Password</T>
                    </Label>
                    <SecretInput
                      id={`${formId}-secret`}
                      value={second}
                      onChange={(event) => setSecond(event.target.value)}
                    />
                  </div>
                </>
              ) : (
                <div className="grid gap-1.5">
                  {auth.type === "browser" ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="justify-self-start"
                        render={<a href={auth.loginUrl} target="_blank" rel="noreferrer" />}
                      >
                        <T>Open the sign-in page</T>
                        <ExternalLinkIcon className="size-3.5" />
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        <T>
                          After you sign in, copy the Cookie request header from your browser's
                          developer tools (Network tab) and paste it here.
                        </T>
                      </p>
                    </>
                  ) : null}
                  <Label htmlFor={`${formId}-secret`}>
                    {auth.type === "browser" ? <T>Cookie</T> : <T>Token</T>}
                  </Label>
                  <SecretInput
                    id={`${formId}-secret`}
                    value={first}
                    autoFocus={auth.type === "token"}
                    onChange={(event) => setFirst(event.target.value)}
                  />
                </div>
              )}
              {failure ? <p className="text-xs text-destructive">{failure}</p> : null}
            </fieldset>
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={!credential || busy}>
            <T>Connect</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Opens the connect dialog for one connector; renders nothing without permission. */
export function ConnectorConnectButton({
  environmentId,
  connector,
  replace = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly connector: ConnectorInfo;
  readonly replace?: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const canConnect = useAtomValue(connectorEnvironment.set.permissionAtom(environmentId));
  if (!canConnect || !connector.definition) return null;
  const name = connectorName(connector);
  return (
    <>
      <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
        {replace
          ? gt("Replace credential")
          : connector.expired
            ? gt("Sign in again")
            : gt("Connect {name}", { name })}
      </Button>
      {open ? (
        <ConnectorConnectDialog
          environmentId={environmentId}
          connector={connector}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

export function ConnectorStatusBadge({ connector }: { readonly connector: ConnectorInfo }) {
  const gt = useGT();
  if (connector.error !== undefined) {
    return (
      <Badge size="sm" variant="error">
        {gt("Invalid", { $context: "connector status" })}
      </Badge>
    );
  }
  if (connector.expired) {
    return (
      <Badge size="sm" variant="warning">
        {gt("Signed out", { $context: "connector status" })}
      </Badge>
    );
  }
  return connector.connected ? (
    <Badge size="sm" variant="success">
      {gt("Connected", { $context: "connector status" })}
    </Badge>
  ) : (
    <Badge size="sm" variant="outline">
      {gt("Not connected", { $context: "connector status" })}
    </Badge>
  );
}

export function ConnectorDisconnectButton({
  environmentId,
  connector,
}: {
  readonly environmentId: EnvironmentId;
  readonly connector: ConnectorInfo;
}) {
  const gt = useGT();
  const canConnect = useAtomValue(connectorEnvironment.set.permissionAtom(environmentId));
  const disconnect = useAtomCommand(connectorEnvironment.set, {
    label: "disconnect connector",
  });
  if (!canConnect) return null;
  const name = connectorName(connector);
  const run = async () => {
    const message = gt("Disconnect {name}? Its saved credential is deleted.", { name });
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (confirmed) {
      await disconnect({ environmentId, input: { connectorId: connector.id, credential: null } });
    }
  };
  return (
    <Button size="xs" variant="ghost-destructive" onClick={() => void run()}>
      {gt("Disconnect")}
    </Button>
  );
}

/** The plugin's connectors that are missing, invalid, unconnected or signed out. */
export const missingConnectors = (connectors: ReadonlyArray<ConnectorInfo> | undefined) =>
  (connectors ?? []).filter((connector) => !connector.connected || connector.expired === true);

/** Shown instead of a plugin view until every connector it names is connected. */
export function ConnectorsNeeded({
  environmentId,
  missing,
}: {
  readonly environmentId: EnvironmentId;
  readonly missing: ReadonlyArray<ConnectorInfo>;
}) {
  const gt = useGT();
  return (
    <Empty>
      <EmptyMedia variant="icon">
        <PlugIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{gt("Connect to see this view")}</EmptyTitle>
        <EmptyDescription>
          {gt("This plugin reads data through connectors that need your sign-in.")}
        </EmptyDescription>
      </EmptyHeader>
      <div className="flex flex-wrap justify-center gap-2">
        {missing.map((connector) =>
          connector.definition ? (
            <ConnectorConnectButton
              key={connector.id}
              environmentId={environmentId}
              connector={connector}
            />
          ) : (
            <Badge key={connector.id} variant="error">
              {gt("Needs {name}", { name: connector.id })}
            </Badge>
          ),
        )}
      </div>
    </Empty>
  );
}
