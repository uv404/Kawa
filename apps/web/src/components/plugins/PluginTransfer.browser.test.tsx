import { EnvironmentId, PluginDistributionError } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { PluginImportButtons } from "./PluginTransfer";

const harness = vi.hoisted(() => ({ importZip: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
const allowed = Atom.make(true);
const installed = Atom.make(AsyncResult.success([]));
vi.mock("../../state/plugins", () => ({
  pluginEnvironment: { importZip: { permissionAtom: () => allowed }, list: () => installed },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => harness.importZip }));
vi.mock("../../state/environments", () => ({ readEnvironment: (id: string) => ({ label: id }) }));
vi.mock("../../confirmDialog", () => ({ requestConfirmDialog: harness.confirm }));
vi.mock("../ui/toast", () => ({ toastManager: { add: harness.toast } }));

it("imports on every selected environment even when replacement is declined on the first", async () => {
  harness.importZip.mockReset();
  harness.confirm.mockReset().mockResolvedValue(false);
  harness.toast.mockReset();
  const windows = EnvironmentId.make("Windows");
  const wsl = EnvironmentId.make("WSL");
  const imported: string[] = [];
  harness.importZip.mockImplementation(async ({ environmentId }: { environmentId: string }) => {
    if (environmentId === windows)
      return AsyncResult.failure(
        Cause.fail(
          new PluginDistributionError({
            reason: "already-exists",
            pluginId: "hello",
            detail: "Already installed",
          }),
        ),
      );
    imported.push(environmentId);
    return AsyncResult.success({ pluginId: "hello", missingConnectors: [] });
  });
  await using screen = await render(<PluginImportButtons environmentIds={[windows, wsl]} />);
  const input = screen.container.querySelector<HTMLInputElement>(
    'input[accept=".zip,application/zip"]',
  )!;
  const files = new DataTransfer();
  files.items.add(new File([new Uint8Array([80, 75])], "hello.zip", { type: "application/zip" }));
  await act(() => {
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect
    .element(screen.getByRole("button", { name: "Import zip", exact: true }))
    .toBeEnabled();
  expect(imported).toEqual([wsl]);
  expect(harness.confirm).toHaveBeenCalledWith(expect.stringContaining("Windows"), {
    variant: "destructive",
  });
  expect(harness.importZip.mock.calls.map(([input]) => input.environmentId)).toEqual([
    windows,
    wsl,
  ]);
  expect(harness.toast).toHaveBeenCalledWith(
    expect.objectContaining({ type: "success", description: "WSL" }),
  );
});
