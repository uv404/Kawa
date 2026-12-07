import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import {
  PluginViewContext,
  usePluginRefresh,
  usePluginPreviewRefresh,
  pluginPreviewChannel,
  pluginPreviewLayout,
} from "./pluginViewHooks";

function Probe(props: { load: () => Promise<number> }) {
  const { value } = usePluginRefresh(props.load, 1_000);
  return <output>{value === undefined ? "none" : `value ${value}`}</output>;
}

const view = (shown: boolean, load: () => Promise<number>) => (
  <PluginViewContext value={{ environmentId: "env" as EnvironmentId, pluginId: "demo", shown }}>
    <Probe load={load} />
  </PluginViewContext>
);

function PreviewProbe(props: { load: () => Promise<number> }) {
  const { value, error } = usePluginPreviewRefresh(props.load, 30_000);
  const layout = pluginPreviewLayout();
  const result = layout.openThread();
  return (
    <output>
      {error ?? `${value ?? "none"} ${String(pluginPreviewChannel())} ${result.reason}`}
    </output>
  );
}

describe("usePluginRefresh", () => {
  it("previews data calls without an environment session or router", async () => {
    using _timers = fakeTimers({ now: 1_000_000 });
    // The isolated preview has neither a live plugin target nor an app router.
    await using screen = await render(<PreviewProbe load={async () => 42} />, { router: false });
    await act(() => vi.advanceTimersByTimeAsync(0));
    await expect.element(screen.getByText("42 undefined preview-unavailable")).toBeInTheDocument();
  });
  it("loads at once, then no more often than every 30 s, and pauses while hidden", async () => {
    let count = 0;
    const load = vi.fn(async () => ++count);
    // The mount schedules the first load.
    using _timers = fakeTimers({ now: 1_000_000 });
    await using screen = await render(view(true, load), { router: false });
    await act(() => vi.advanceTimersByTimeAsync(0));
    await expect.element(screen.getByText("value 1")).toBeInTheDocument();

    // The 1 s the view asked for is raised to the 30 s floor.
    await act(() => vi.advanceTimersByTimeAsync(29_000));
    expect(load).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    await expect.element(screen.getByText("value 2")).toBeInTheDocument();

    await screen.rerender(view(false, load));
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(load).toHaveBeenCalledTimes(2);

    // Shown again after the interval passed: loads at once.
    await screen.rerender(view(true, load));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await expect.element(screen.getByText("value 3")).toBeInTheDocument();
  });
});
