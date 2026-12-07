import * as DndCore from "@dnd-kit/core";
import * as DndModifiers from "@dnd-kit/modifiers";
import * as DndSortable from "@dnd-kit/sortable";
import * as DndUtilities from "@dnd-kit/utilities";
import { GripVerticalIcon } from "lucide-react";
import * as React from "react";
import * as ReactDOM from "react-dom";
import * as JsxRuntime from "react/jsx-runtime";
import * as Recharts from "recharts";
import { expect, it } from "vite-plus/test";

import * as Ui from "./pluginUiModule";
import { usePluginChannel, usePluginRefresh, usePluginLayout } from "./pluginViewHooks";

it("preserves the shared exports kept plugin views can import", () => {
  const modules = {
    react: React,
    "react/jsx-runtime": JsxRuntime,
    "react-dom": ReactDOM,
    "tonicode/ui": Ui,
    tonicode: {
      useChannel: usePluginChannel,
      useRefresh: usePluginRefresh,
      useLayout: usePluginLayout,
    },
    recharts: Recharts,
    "@dnd-kit/core": DndCore,
    "@dnd-kit/modifiers": DndModifiers,
    "@dnd-kit/sortable": DndSortable,
    "@dnd-kit/utilities": DndUtilities,
  };
  expect(
    Object.fromEntries(
      Object.entries(modules).map(([name, module]) => [
        name,
        Object.keys(module)
          .filter((key) => key !== "default")
          .toSorted(),
      ]),
    ),
  ).toMatchSnapshot();
  // Icon libraries add thousands of aliases; keep the fixture's stable icon contract explicit.
  expect(GripVerticalIcon).toBeDefined();
});
