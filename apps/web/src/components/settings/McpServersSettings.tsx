import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  McpServerConnectionStatus,
  McpServerEntry,
  McpServerList,
  McpServerTools,
  ProjectId,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { PencilIcon, PlusIcon, RefreshCwIcon, Trash2Icon, XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { cn } from "~/lib/utils";
import { mcpServerEnvironment } from "../../state/mcpServers";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Skeleton } from "../ui/skeleton";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  emptyMcpServerDraft,
  mcpServerDraftFromEntry,
  mcpServerUpsertInput,
  type McpServerDraft,
} from "./McpServersSettings.logic";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SecretInput } from "./SecretInput";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";

/** The enabled providers whose agent loads this list, as the server reports them. */
function McpServersUsedBy({ users }: { readonly users: McpServerList["usedBy"] }) {
  return (
    <span className="flex flex-wrap items-center gap-x-1.5">
      <T>Used by:</T>
      {users.map((user) => (
        <span key={user.instanceId} className="inline-flex items-center gap-1">
          <ProviderInstanceIcon
            driverKind={user.driverKind}
            displayName={user.displayName}
            accentColor={user.accentColor}
            showBadge={false}
            size="compact"
          />
          {user.displayName}
        </span>
      ))}
    </span>
  );
}

const failureText = (result: Parameters<typeof squashAtomCommandFailure>[0], fallback: string) => {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : fallback;
};

export function McpServersSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { environment, scope } = useSettingsScope();
  const environmentId =
    environment?.connection.phase === "connected" ? environment.environmentId : null;
  // The settings scope bar picks the project whose .mcp.json this page shows.
  const projectId =
    scope.kind === "project" || scope.kind === "checkout"
      ? scope.members.find((member) => member.environmentId === environmentId)?.id
      : undefined;
  return (
    <SettingsPageContainer>
      {environmentId === null ? (
        <SettingsSection {...searchableSetting("mcp-servers")}>
          <SettingsRow title={gt("Connect an environment to manage its MCP servers.")} />
        </SettingsSection>
      ) : (
        <McpServersSection
          key={`${environmentId}:${projectId ?? ""}`}
          environmentId={environmentId}
          projectId={projectId}
        />
      )}
    </SettingsPageContainer>
  );
}

function McpServersSection({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const input = projectId ? { projectId } : {};
  const query = useEnvironmentQuery(mcpServerEnvironment.servers({ environmentId, input }));
  const canEdit = useAtomValue(mcpServerEnvironment.upsert.permissionAtom(environmentId));
  const checkStatus = useAtomCommand(mcpServerEnvironment.status, { label: "check MCP servers" });
  const remove = useAtomCommand(mcpServerEnvironment.remove, { label: "remove MCP server" });
  const canToggle = useAtomValue(mcpServerEnvironment.setEnabled.permissionAtom(environmentId));
  const setEnabled = useAtomCommand(mcpServerEnvironment.setEnabled, {
    label: "turn MCP server on or off",
  });
  const [statuses, setStatuses] = useState<Readonly<Record<string, McpServerConnectionStatus>>>({});
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ readonly entry: McpServerEntry | null } | null>(null);

  const runCheck = async () => {
    setChecking(true);
    setFailure(null);
    const result = await checkStatus({ environmentId, input });
    setChecking(false);
    if (result._tag === "Success") setStatuses(result.value.statuses);
    else if (!isAtomCommandInterrupted(result))
      setFailure(failureText(result, gt("The request failed.")));
  };

  // Claude Code reads its MCP list when a session starts, so say when a change takes effect.
  const savedToastRef = useRef<string | null>(null);
  const confirmSaved = () => {
    if (savedToastRef.current !== null) toastManager.close(savedToastRef.current);
    savedToastRef.current = toastManager.add(
      stackedThreadToast({
        type: "success",
        title: gt("Saved. New threads use it now; open threads pick it up after /clear."),
      }),
    );
  };

  const removeServer = async (entry: McpServerEntry) => {
    const message = gt("Remove {name}? Agents that use this list stop using it too.", {
      name: entry.name,
    });
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setFailure(null);
    const result = await remove({
      environmentId,
      input: { ...input, scope: entry.scope, name: entry.name },
    });
    if (result._tag === "Success") confirmSaved();
    else if (!isAtomCommandInterrupted(result))
      setFailure(failureText(result, gt("The request failed.")));
  };

  const toggleServer = async (entry: McpServerEntry, enabled: boolean) => {
    if (!projectId) return;
    setFailure(null);
    const result = await setEnabled({
      environmentId,
      input: { projectId, name: entry.name, enabled },
    });
    if (result._tag === "Success") confirmSaved();
    else if (!isAtomCommandInterrupted(result))
      setFailure(failureText(result, gt("The request failed.")));
  };

  const list = query.data;
  // With no enabled provider loading this list, an edit would reach no agent.
  const unused = list !== null && list.usedBy.length === 0;
  const editable = canEdit && !unused;
  return (
    <>
      <SettingsSection
        {...searchableSetting("mcp-servers")}
        description={list?.usedBy.length ? <McpServersUsedBy users={list.usedBy} /> : undefined}
        headerAction={
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={!editable || checking || !list?.servers.length}
              onClick={() => void runCheck()}
            >
              <RefreshCwIcon className="size-3" />
              <T>Check connections</T>
            </Button>
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={!editable || list === null}
              onClick={() => setEditor({ entry: null })}
            >
              <PlusIcon className="size-3" />
              <T>Add server</T>
            </Button>
          </div>
        }
      >
        {unused ? <SettingsRow title={gt("No enabled provider uses MCP servers.")} /> : null}
        {failure ? (
          <SettingsRow title={<span className="text-destructive">{failure}</span>} />
        ) : null}
        {list?.problems.map((problem) => (
          <SettingsRow
            key={problem.path}
            title={<span className="text-destructive">{problem.message}</span>}
            description={problem.path}
          />
        ))}
        {list === null && query.isPending ? (
          <div className="grid gap-3 px-4 py-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : list === null && query.error !== null ? (
          <SettingsRow
            title={gt("Could not load MCP servers")}
            description={query.error}
            control={
              <Button size="xs" variant="outline" onClick={query.refresh}>
                <T>Retry</T>
              </Button>
            }
          />
        ) : list?.servers.length === 0 ? (
          <SettingsRow
            title={gt("No MCP servers yet")}
            description={gt("Servers you add here are shared with the agents above.")}
          />
        ) : (
          list?.servers.map((entry) => (
            <McpServerRow
              key={`${entry.scope}:${entry.name}`}
              entry={entry}
              status={statuses[entry.name]}
              canEdit={editable && entry.editable}
              onEdit={() => setEditor({ entry })}
              onRemove={() => void removeServer(entry)}
              toggle={
                canToggle && !unused
                  ? {
                      hasProject: projectId !== undefined,
                      onChange: (enabled) => void toggleServer(entry, enabled),
                    }
                  : null
              }
            />
          ))
        )}
      </SettingsSection>
      {editor && list ? (
        <McpServerEditorDialog
          environmentId={environmentId}
          projectId={projectId}
          entry={editor.entry}
          onClose={() => setEditor(null)}
          onSaved={confirmSaved}
        />
      ) : null}
    </>
  );
}

function McpServerRow({
  entry,
  status,
  canEdit,
  onEdit,
  onRemove,
  toggle,
}: {
  readonly entry: McpServerEntry;
  readonly status: McpServerConnectionStatus | undefined;
  readonly canEdit: boolean;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  readonly toggle: {
    readonly hasProject: boolean;
    readonly onChange: (enabled: boolean) => void;
  } | null;
}) {
  const gt = useGT();
  const scopeLabel = {
    user: gt("User", { $context: "MCP server scope" }),
    project: gt("Project", { $context: "MCP server scope" }),
    local: gt("Local", { $context: "MCP server scope" }),
  }[entry.scope];
  const statusLabel = !entry.enabled
    ? gt("Off in this project")
    : status === undefined
      ? null
      : {
          connected: gt("Connected"),
          failed: gt("Failed to connect"),
          "needs-auth": gt("Needs sign-in"),
          pending: gt("Waiting for approval"),
          unknown: gt("Unknown"),
        }[status];
  const target =
    entry.url ?? [entry.command, ...(entry.args ?? [])].filter((part) => part).join(" ");
  return (
    <SettingsRow
      title={
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              status === "connected"
                ? "bg-success"
                : status === "failed"
                  ? "bg-destructive"
                  : status === "needs-auth" || status === "pending"
                    ? "bg-warning"
                    : "bg-muted-foreground/35",
            )}
          />
          <span className="truncate">{entry.name}</span>
          <Badge variant="outline" size="sm">
            {scopeLabel}
          </Badge>
          {statusLabel ? (
            <span className="text-xs text-muted-foreground">{statusLabel}</span>
          ) : null}
        </span>
      }
      description={
        <>
          <span className="break-all font-mono">{target}</span>
          {entry.tools ? <McpServerToolsLine tools={entry.tools} /> : null}
        </>
      }
      control={
        <div className="flex items-center gap-1">
          {canEdit ? (
            <>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                onClick={onEdit}
                aria-label={gt("Edit {name}", { name: entry.name })}
              >
                <PencilIcon className="size-3.5" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-destructive"
                onClick={onRemove}
                aria-label={gt("Remove {name}", { name: entry.name })}
              >
                <Trash2Icon className="size-3.5" />
              </Button>
            </>
          ) : null}
          {toggle === null ? null : toggle.hasProject ? (
            <Switch
              checked={entry.enabled}
              onCheckedChange={toggle.onChange}
              aria-label={gt("Use {name} in this project", { name: entry.name })}
            />
          ) : (
            <Tooltip>
              <TooltipTrigger
                render={
                  // A disabled switch gets no pointer events, so the tooltip hangs on its wrapper.
                  <span className="inline-flex">
                    <Switch
                      checked
                      disabled
                      aria-label={gt("Use {name} in this project", { name: entry.name })}
                    />
                  </span>
                }
              />
              <TooltipPopup>
                <T>Pick a project in the bar above to turn servers on or off for it.</T>
              </TooltipPopup>
            </Tooltip>
          )}
        </div>
      }
    />
  );
}

/** "~3.2k": the estimate is rough, so one decimal is all it earns. */
const approxCount = (value: number) =>
  value >= 1000 ? `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k` : `${value}`;

function McpServerToolsLine({ tools }: { readonly tools: McpServerTools }) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const checked = gt("checked {time}", {
    time: formatRelativeTimeLabel(tools.checkedAt, undefined, messages),
  });
  if (tools.failure) {
    return (
      <span className="block">
        {gt("Couldn't list its tools")} · {checked}
      </span>
    );
  }
  return (
    <span className="block">
      <InlineButton tone="muted" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {gt("{count, plural, =1 {1 tool} other {{count} tools}}", { count: tools.tools.length })}
      </InlineButton>{" "}
      · {gt("~{tokens} tokens", { tokens: approxCount(tools.approxTokens) })} · {checked}
      {open ? (
        <span className="mt-1 block space-y-0.5">
          {tools.tools.map((tool) => (
            <span key={tool.name} className="block">
              <span className="font-mono text-foreground">{tool.name}</span>
              {tool.description ? <>: {tool.description}</> : null}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

function McpServerEditorDialog({
  environmentId,
  projectId,
  entry,
  onClose,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
  readonly entry: McpServerEntry | null;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const formId = useId();
  const upsert = useAtomCommand(mcpServerEnvironment.upsert, { label: "save MCP server" });
  const [draft, setDraft] = useState<McpServerDraft>(() =>
    entry ? mcpServerDraftFromEntry(entry) : emptyMcpServerDraft("user"),
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const update = (patch: Partial<McpServerDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const stdio = draft.transport === "stdio";
  const canSave =
    !busy && draft.name.trim() !== "" && (stdio ? draft.command.trim() : draft.url.trim()) !== "";

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setFailure(null);
    const result = await upsert({
      environmentId,
      input: mcpServerUpsertInput(draft, entry?.name, projectId),
    });
    setBusy(false);
    if (result._tag === "Success") {
      onSaved();
      onClose();
    } else if (!isAtomCommandInterrupted(result))
      setFailure(failureText(result, gt("The request failed.")));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {entry ? (
              <T>
                Edit <Var>{entry.name}</Var>
              </T>
            ) : (
              <T>Add an MCP server</T>
            )}
          </DialogTitle>
          <DialogDescription>
            <T>Saved where the agents above read it, so their own command-line tools see it too.</T>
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
              <div className="grid gap-1.5">
                <Label htmlFor={`${formId}-name`}>
                  <T>Name</T>
                </Label>
                <Input
                  id={`${formId}-name`}
                  value={draft.name}
                  placeholder="docs"
                  autoFocus
                  onChange={(event) => update({ name: event.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label>
                    <T>Saved for</T>
                  </Label>
                  <Select
                    value={draft.scope}
                    disabled={entry !== null}
                    onValueChange={(next) => next && update({ scope: next })}
                  >
                    <SelectTrigger size="sm" aria-label={gt("Saved for")}>
                      <SelectValue>
                        {
                          {
                            user: gt("You, in every project"),
                            local: gt("Only me, in this project"),
                            project: gt("This project"),
                          }[draft.scope]
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="user">{gt("You, in every project")}</SelectItem>
                      {projectId ? (
                        <>
                          <SelectItem value="local">{gt("Only me, in this project")}</SelectItem>
                          <SelectItem value="project">{gt("This project")}</SelectItem>
                        </>
                      ) : null}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label>
                    <T>Transport</T>
                  </Label>
                  <Select
                    value={draft.transport}
                    onValueChange={(next) => next && update({ transport: next })}
                  >
                    <SelectTrigger size="sm" aria-label={gt("Transport")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="stdio">stdio</SelectItem>
                      <SelectItem value="http">HTTP</SelectItem>
                      <SelectItem value="sse">SSE</SelectItem>
                    </SelectPopup>
                  </Select>
                </div>
              </div>
              {stdio ? (
                <>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${formId}-command`}>
                      <T>Command</T>
                    </Label>
                    <Input
                      id={`${formId}-command`}
                      value={draft.command}
                      placeholder="npx"
                      onChange={(event) => update({ command: event.target.value })}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${formId}-args`}>
                      <T>Arguments, one per line</T>
                    </Label>
                    <Textarea
                      id={`${formId}-args`}
                      value={draft.args}
                      onChange={(event) => update({ args: event.target.value })}
                    />
                  </div>
                </>
              ) : (
                <div className="grid gap-1.5">
                  <Label htmlFor={`${formId}-url`}>
                    <T>URL</T>
                  </Label>
                  <Input
                    id={`${formId}-url`}
                    value={draft.url}
                    placeholder="https://example.com/mcp"
                    onChange={(event) => update({ url: event.target.value })}
                  />
                </div>
              )}
              <McpServerValues draft={draft} onChange={(values) => update({ values })} />
              {draft.scope === "project" ? (
                <p className="text-xs text-muted-foreground">
                  {gt(
                    ".mcp.json is usually committed. Put secrets in user servers, or reference an environment variable such as {example}.",
                    { example: "${API_TOKEN}" },
                  )}
                </p>
              ) : null}
              {failure ? <p className="text-xs text-destructive">{failure}</p> : null}
            </fieldset>
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={!canSave}>
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Env vars for stdio, headers for HTTP and SSE. Values are write-only, like any stored secret. */
function McpServerValues({
  draft,
  onChange,
}: {
  readonly draft: McpServerDraft;
  readonly onChange: (values: McpServerDraft["values"]) => void;
}) {
  const gt = useGT();
  const stdio = draft.transport === "stdio";
  const replace = (index: number, patch: Partial<McpServerDraft["values"][number]>) =>
    onChange(draft.values.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  return (
    <div className="grid gap-1.5">
      <Label>{stdio ? <T>Environment variables</T> : <T>Headers</T>}</Label>
      {draft.values.map((row, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- rows have no identity until a key is typed.
        <div key={index} className="flex items-center gap-2">
          <Input
            size="sm"
            className="w-40"
            value={row.key}
            disabled={row.stored}
            // oxlint-disable-next-line t3code/no-untranslated-copy -- example variable and header names stay English.
            placeholder={stdio ? "API_TOKEN" : "Authorization"}
            aria-label={gt("Name")}
            onChange={(event) => replace(index, { key: event.target.value })}
          />
          <SecretInput
            size="sm"
            className="min-w-0 flex-1"
            configured={row.stored}
            value={row.value}
            aria-label={gt("Value of {name}", { name: row.key })}
            onChange={(event) => replace(index, { value: event.target.value })}
          />
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-destructive"
            aria-label={gt("Remove {name}", { name: row.key })}
            onClick={() => onChange(draft.values.filter((_, at) => at !== index))}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => onChange([...draft.values, { key: "", value: "", stored: false }])}
        >
          <PlusIcon className="size-3.5" />
          {stdio ? <T>Add variable</T> : <T>Add header</T>}
        </Button>
      </div>
    </div>
  );
}
