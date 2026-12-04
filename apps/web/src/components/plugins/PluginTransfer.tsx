import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  PluginDistributionError,
  type PluginInfo,
  PLUGIN_ZIP_MAX_BYTES,
} from "@t3tools/contracts";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { AsyncResult, Atom } from "effect/reactivity";
import JSZip from "jszip";
import { DownloadIcon } from "lucide-react";
import { useRef, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { pluginEnvironment } from "../../state/plugins";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironment } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

const isDistributionError = Schema.is(PluginDistributionError);

const isPackaged = (relativePath: string) =>
  relativePath
    .split("/")
    .every((segment) => !segment.startsWith(".") && segment !== "node_modules");

/** A picked folder as a zip; `node_modules` and dot files (such as `.npmrc`) stay behind. */
async function zipFolder(files: ReadonlyArray<File>) {
  const zip = new JSZip();
  for (const file of files) {
    const relative = file.webkitRelativePath || file.name;
    if (isPackaged(relative)) zip.file(relative, await file.arrayBuffer());
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** Import a plugin from a zip or a folder; asks before replacing a plugin with the same id. */
export function PluginImportButtons({
  environmentIds,
}: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
}) {
  const gt = useGT();
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const importZip = useAtomCommand(pluginEnvironment.importZip, {
    label: "import plugin",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const canImport = useAtomValue(
    Atom.make(
      (get) =>
        environmentIds.length > 0 &&
        environmentIds.every((id) => get(pluginEnvironment.importZip.permissionAtom(id))),
    ),
  );

  const upload = async (bytes: Uint8Array) => {
    if (bytes.byteLength > PLUGIN_ZIP_MAX_BYTES) {
      toastManager.add({ type: "error", title: gt("This plugin is too large to import.") });
      return;
    }
    const zipBase64 = Base64.encode(bytes);
    for (const environmentId of environmentIds) {
      const installed = AsyncResult.getOrElse(
        appAtomRegistry.get(pluginEnvironment.list({ environmentId, input: {} })),
        () => null,
      );
      const label = readEnvironment(environmentId)?.label ?? environmentId;
      let result = await importZip({ environmentId, input: { zipBase64 } });
      let error = result._tag === "Failure" ? squashAtomCommandFailure(result) : undefined;
      if (isDistributionError(error) && error.reason === "already-exists") {
        const { pluginId } = error;
        const message = `${label}: ${gt("Replace {name}? Its data stays.", {
          name: installed?.find(({ id }) => id === pluginId)?.manifest?.name ?? pluginId,
        })}`;
        const confirmed =
          (await requestConfirmDialog(message, { variant: "destructive" })) ??
          window.confirm(message);
        if (!confirmed) continue;
        result = await importZip({ environmentId, input: { zipBase64, overwrite: true } });
        error = result._tag === "Failure" ? squashAtomCommandFailure(result) : undefined;
      }
      if (error !== undefined) {
        toastManager.add({
          type: "error",
          title: gt("Could not import the plugin"),
          description: `${label}: ${error instanceof Error ? error.message : String(error)}`,
        });
      } else if (result._tag === "Success") {
        toastManager.add({
          type: result.value.npmError === undefined ? "success" : "warning",
          description: label,
          title:
            result.value.npmError === undefined
              ? gt("Imported {name}", { name: result.value.pluginId })
              : gt("Imported {name}, but installing its dependencies failed", {
                  name: result.value.pluginId,
                }),
        });
      }
    }
  };

  const run = async (read: () => Promise<Uint8Array>) => {
    setBusy(true);
    await read()
      .then(upload)
      .finally(() => setBusy(false));
  };

  return (
    <span className="flex items-center gap-2">
      <input
        ref={zipInput}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void run(async () => new Uint8Array(await file.arrayBuffer()));
        }}
      />
      <input
        ref={folderInput}
        type="file"
        className="hidden"
        // @ts-expect-error -- React does not type the non-standard folder picker attribute.
        webkitdirectory=""
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          if (files.length > 0) void run(() => zipFolder(files));
        }}
      />
      <Button
        size="xs"
        variant="outline"
        disabled={busy || !canImport}
        onClick={() => zipInput.current?.click()}
      >
        {gt("Import zip")}
      </Button>
      <Button
        size="xs"
        variant="outline"
        disabled={busy || !canImport}
        onClick={() => folderInput.current?.click()}
      >
        {gt("Import folder")}
      </Button>
    </span>
  );
}

export function PluginExportButton({
  environmentId,
  plugin,
}: {
  readonly environmentId: EnvironmentId;
  readonly plugin: PluginInfo;
}) {
  const gt = useGT();
  const exportZip = useAtomCommand(pluginEnvironment.exportZip, { label: "export plugin" });
  const name = plugin.manifest?.name ?? plugin.id;
  const download = async () => {
    const result = await exportZip({ environmentId, input: { pluginId: plugin.id } });
    if (result._tag !== "Success") return;
    const bytes = Base64.decode(result.value.zipBase64);
    if (Result.isFailure(bytes)) return;
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(bytes.success)], { type: "application/zip" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = result.value.fileName;
    anchor.click();
    // Delay revocation so browsers can open the download stream.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      onClick={() => void download()}
      aria-label={gt("Export {name} as a zip", { name })}
    >
      <DownloadIcon className="size-3.5" />
    </Button>
  );
}

/** A connector the plugin names that this machine lacks, added from the copy the plugin carries. */
export function PluginAddConnectorButton({
  environmentId,
  pluginId,
  connectorId,
}: {
  readonly environmentId: EnvironmentId;
  readonly pluginId: string;
  readonly connectorId: string;
}) {
  const gt = useGT();
  const addConnector = useAtomCommand(pluginEnvironment.addConnector, { label: "add connector" });
  return (
    <Button
      size="xs"
      variant="outline"
      onClick={() => void addConnector({ environmentId, input: { pluginId, connectorId } })}
    >
      {gt("Needs {name} · Add it", { name: connectorId })}
    </Button>
  );
}
