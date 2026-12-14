import { use, useState } from "react";
import { ChatPaneControlsContext } from "~/components/chatPaneControls";
import { PaneWindowControls } from "~/components/chat/PaneWindowControls";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { act, render } from "../../test/render";
import { SpatialEngine, type SpatialPane } from "./SpatialEngine";

function Workspace({ onNewThread, width }: { onNewThread: () => void; width: number }) {
  const [active, setActive] = useState<string | null>("one");
  return (
    <div style={{ width, height: 700 }}>
      <SpatialEngine
        panes={[
          { id: "one", title: "First" },
          { id: "two", title: "Second" },
        ]}
        activePaneId={active}
        onFocusPane={setActive}
        onClosePane={() => {}}
        onExit={() => {}}
        onNewThread={onNewThread}
        storageKey="test-spatial-controls"
        renderPane={(id, { focused }) => (
          <div data-testid={id} data-focused={focused}>
            {id}
          </div>
        )}
      />
    </div>
  );
}

describe("copied Onirigiri toolbar", () => {
  it.each([390, 1240])("navigates and toggles full screen in a %ipx workspace", async (width) => {
    for (const key of [
      "test-spatial-controls",
      "kawa:spatial-toolbar:workspace-preferences",
      "kawa:spatial-toolbar:layout-mode",
    ]) {
      localStorage.removeItem(key);
    }
    const onNewThread = vi.fn();
    await using screen = await render(<Workspace onNewThread={onNewThread} width={width} />);
    const workspace = screen.getByRole("region", { name: "Thread workspace" });
    const controls = screen.getByRole("button", { name: "Workspace controls", exact: true });
    const fullScreen = screen.getByRole("button", { name: "Full screen panes" });
    await vi.waitFor(() =>
      expect(
        screen.container.querySelector('[data-onirigiri-minimap-pane-id="one"]'),
      ).not.toBeNull(),
    );
    await userEvent.click(screen.getByRole("button", { name: /Move cursor right/ }));
    await expect.element(screen.getByTestId("two")).toHaveAttribute("data-focused", "true");
    await userEvent.click(controls);
    await userEvent.click(fullScreen);
    await expect.element(workspace).toHaveAttribute("data-compact-layout", "true");
    await userEvent.click(screen.getByRole("button", { name: /Move cursor left/ }));
    await expect.element(screen.getByTestId("one")).toHaveAttribute("data-focused", "true");
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
    await expect.element(screen.getByTestId("two")).toHaveAttribute("data-focused", "true");
    await userEvent.click(controls);
    await userEvent.click(fullScreen);
    await expect.element(workspace).toHaveAttribute("data-compact-layout", "false");
    await userEvent.click(controls);
    await userEvent.click(screen.getByRole("button", { name: "Advanced workspace controls" }));
    await userEvent.click(screen.getByRole("button", { name: /Zoom:/ }));
    await userEvent.click(page.getByRole("radio", { name: "Near" }));
    await expect.element(screen.getByRole("button", { name: "Zoom: Near" })).toBeVisible();
    await userEvent.click(screen.getByTestId("two"));
    await userEvent.click(screen.getByRole("button", { name: "New thread" }));
    expect(onNewThread).toHaveBeenCalledOnce();
  });
});

function PaneHeader() {
  const controls = use(ChatPaneControlsContext);
  return controls ? (
    <header data-chat-header>
      <PaneWindowControls controls={controls} />
    </header>
  ) : null;
}

function PaneWorkspace() {
  const [panes, setPanes] = useState<SpatialPane[]>([
    { id: "one", title: "First" },
    { id: "two", title: "Second" },
  ]);
  const [active, setActive] = useState<string | null>("one");
  return (
    <div style={{ width: 1060, height: 600 }}>
      <SpatialEngine
        panes={panes}
        activePaneId={active}
        onFocusPane={setActive}
        onAddPane={(id) => {
          setPanes((current) => [...current, { id: "new", title: "New", insertRightOf: id }]);
          setActive("new");
        }}
        onClosePane={(id) => {
          setPanes((current) => current.filter((pane) => pane.id !== id));
          setActive("one");
        }}
        onExit={() => {}}
        onNewThread={() => {}}
        storageKey="test-pane-window-controls"
        renderPane={(id) => (
          <div data-testid={id}>
            <PaneHeader />
          </div>
        )}
      />
    </div>
  );
}

it("uses the pane header to maximize, restore, insert to the right, and close", async () => {
  localStorage.removeItem("test-pane-window-controls");
  localStorage.removeItem("kawa:spatial-toolbar:workspace-preferences");
  await using screen = await render(<PaneWorkspace />);
  const first = screen.getByTestId("one");
  await userEvent.click(first.getByRole("button", { name: "Maximize pane" }));
  const restore = first.getByRole("button", { name: "Restore pane" });
  await expect.element(restore).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(restore);
  await userEvent.click(first.getByRole("button", { name: "Add pane to the right" }));
  const added = screen.getByTestId("new");
  await expect.element(added).toBeVisible();
  await vi.waitFor(() => {
    const saved = JSON.parse(localStorage.getItem("test-pane-window-controls") ?? "null");
    const order = saved?.columns.map(
      (column: { cells: { paneId: string }[] }) => column.cells[0]?.paneId,
    );
    expect(order).toEqual(["one", "new", "two"]);
  });
  await userEvent.click(added.getByRole("button", { name: "Close pane" }));
  await expect.element(added).not.toBeInTheDocument();
});

function RowsWorkspace({ onSelect }: { onSelect: (id: string) => void }) {
  const [active, setActive] = useState("one");
  return (
    <div style={{ width: 1060, height: 600 }}>
      <SpatialEngine
        panes={[
          { id: "one", title: "First", projectKey: "A" },
          { id: "two", title: "Second", projectKey: "A" },
          { id: "three", title: "Third", projectKey: "B" },
          { id: "four", title: "Fourth", projectKey: "B" },
        ]}
        activePaneId={active}
        onFocusPane={(id) => {
          setActive(id);
          onSelect(id);
        }}
        onClosePane={() => {}}
        onExit={() => {}}
        onNewThread={() => {}}
        storageKey="test-spatial-rows"
        renderPane={(id) => (
          <div
            data-pane-editor={id}
            data-testid="composer-editor"
            contentEditable
            suppressContentEditableWarning
          >
            {id}
          </div>
        )}
      />
    </div>
  );
}

it("navigates all four panes in overview and follows the thread only after leaving", async () => {
  localStorage.removeItem("test-spatial-rows");
  localStorage.removeItem("kawa:spatial-toolbar:workspace-preferences");
  localStorage.setItem("kawa:spatial-toolbar:layout-mode", "rows");
  const onSelect = vi.fn();
  await using screen = await render(<RowsWorkspace onSelect={onSelect} />);
  const workspace = screen.getByRole("region", { name: "Thread workspace" });
  const status = workspace.getByRole("status");
  await userEvent.click(screen.getByRole("button", { name: "Open workspace overview" }));
  await expect.element(workspace).toHaveAttribute("data-presentation-mode", "overview");
  const directions = [
    ["right", "Grid cell (1, 0), split 1: Second."],
    ["down", "Grid cell (1, 1), split 1: Fourth."],
    ["left", "Grid cell (0, 1), split 1: Third."],
  ] as const;
  for (const [direction, announcement] of directions) {
    await userEvent.click(screen.getByRole("button", { name: `Move cursor ${direction}` }));
    await expect.element(status).toHaveTextContent(announcement);
    expect(onSelect).not.toHaveBeenCalled();
  }
  workspace.element().focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(onSelect).toHaveBeenCalledWith("three"));
  expect(onSelect).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Move cursor up" }));
  await vi.waitFor(() => expect(onSelect).toHaveBeenLastCalledWith("one"));
});

it("uses Alt+Left once from the composer and cancels browser Back", async () => {
  localStorage.removeItem("test-spatial-rows");
  localStorage.removeItem("kawa:spatial-toolbar:workspace-preferences");
  const onSelect = vi.fn();
  await using screen = await render(<RowsWorkspace onSelect={onSelect} />);
  await userEvent.click(screen.getByRole("button", { name: "Move cursor right" }));
  await vi.waitFor(() => expect(onSelect).toHaveBeenLastCalledWith("two"));
  onSelect.mockClear();

  const editor = screen.container.querySelector<HTMLElement>('[data-pane-editor="two"]')!;
  const event = new KeyboardEvent("keydown", {
    key: "ArrowLeft",
    code: "ArrowLeft",
    altKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(() => {
    editor.focus();
    document.getSelection()?.collapse(editor.firstChild, 0);
    editor.dispatchEvent(event);
  });

  expect(event.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(onSelect).toHaveBeenCalledExactlyOnceWith("one"));
});

it("enables vertical buttons and Alt+Up/Down when switching from strip to 2D", async () => {
  localStorage.removeItem("test-spatial-rows");
  localStorage.removeItem("kawa:spatial-toolbar:workspace-preferences");
  localStorage.setItem("kawa:spatial-toolbar:layout-mode", "strip");
  const onSelect = vi.fn();
  await using screen = await render(<RowsWorkspace onSelect={onSelect} />);
  const up = screen.getByRole("button", { name: "Move cursor up" });
  const down = screen.getByRole("button", { name: "Move cursor down" });
  await expect.element(up).toHaveAttribute("aria-disabled", "true");
  await expect.element(down).toHaveAttribute("aria-disabled", "true");

  await userEvent.click(screen.getByRole("button", { name: "Workspace controls", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Advanced workspace controls" }));
  await userEvent.click(screen.getByRole("button", { name: "Switch to 2D layout" }));
  await expect.element(up).not.toHaveAttribute("aria-disabled", "true");
  await expect.element(down).not.toHaveAttribute("aria-disabled", "true");

  await userEvent.click(screen.getByText("one", { exact: true }));
  await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
  await vi.waitFor(() => expect(onSelect).toHaveBeenLastCalledWith("three"));
  await userEvent.click(screen.getByText("three", { exact: true }));
  await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
  await vi.waitFor(() => expect(onSelect).toHaveBeenLastCalledWith("one"));
});
