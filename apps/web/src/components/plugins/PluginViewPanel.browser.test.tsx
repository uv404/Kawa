import type { EnvironmentId, PluginInfo } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { PluginViewPanel } from "./PluginViewPanel";
import type { PluginViewLoad } from "./pluginViews";

const plugin: PluginInfo = { id: "tool-display", revision: "1" };

vi.mock(import("../../state/plugins"), async (original) => ({
  ...(await original()),
  usePlugins: () => [plugin],
}));

function BrokenRow(): never {
  throw new Error("This display always fails.");
}
function CardRow({ input }: { input?: unknown }) {
  const call = input as { input?: { title?: string } } | undefined;
  return <p>Card added: {call?.input?.title}</p>;
}
const loads: Record<string, Promise<PluginViewLoad>> = {
  "broken-row": Promise.resolve({ ok: true, View: BrokenRow }),
  "card-row": Promise.resolve({ ok: true, View: CardRow }),
  missing: Promise.resolve({ ok: false, error: "not found" }),
};
vi.mock(import("./pluginViews"), async (original) => ({
  ...(await original()),
  pluginViewLoad: (_environmentId: EnvironmentId | null, _pluginId: string, viewId: string) =>
    loads[viewId]!,
}));

const panel = (viewId: string) => (
  <PluginViewPanel
    environmentId={"env" as EnvironmentId}
    pluginId="tool-display"
    viewId={viewId}
    input={{ input: { title: "Ship it" } }}
    shown
    fallback={<p>Default tool row</p>}
  />
);

describe("PluginViewPanel with a fallback", () => {
  it("renders the plugin's tool display", async () => {
    await using screen = await render(panel("card-row"), { router: false });
    await expect.element(screen.getByText("Card added: Ship it")).toBeInTheDocument();
  });

  it("shows the default row when the display crashes or cannot load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await using crashed = await render(panel("broken-row"), { router: false });
    await expect.element(crashed.getByText("Default tool row")).toBeInTheDocument();
    await using missing = await render(panel("missing"), { router: false });
    await expect.element(missing.getByText("Default tool row")).toBeInTheDocument();
  });
});
