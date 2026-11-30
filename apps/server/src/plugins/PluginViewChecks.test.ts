import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { inspectPreviewLayout } from "../preview/PreviewLayout.ts";
import { inspectPluginView } from "./PluginViewChecks.ts";

// The plugin preview's report runs both probes on its root; these fixtures cover each warning.
const ROOT = "[data-plugin-preview-root]";
let browser: Browser;
let context: BrowserContext;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 400, height: 300 } });
});
afterAll(async () => {
  await browser?.close();
});

const warningsFor = async (body: string) => {
  const page = await context.newPage();
  await page.setContent(`<!doctype html><style>body { margin: 0 }</style>
    <main data-plugin-preview-root style="width: 400px; height: 300px; overflow: auto">${body}</main>`);
  const [layout, view] = await Promise.all([
    inspectPreviewLayout(page, ROOT),
    inspectPluginView(page, ROOT),
  ]);
  await page.close();
  return [...(layout ?? []), ...(view ?? [])];
};

describe("plugin view layout warnings", () => {
  it("reports nothing for a clean view", async () => {
    expect(
      await warningsFor(`
        <h2 style="color: var(--foreground)">Board</h2>
        <div class="recharts-responsive-container" style="height: 120px">
          <svg width="200" height="120"><rect width="20" height="40" fill="var(--chart-1)" /></svg>
        </div>
        <p style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; width: 80px">
          A long label that ends in an ellipsis
        </p>`),
    ).toEqual([]);
  });

  it.each([
    ["an empty view", "<div></div>", "rendered nothing visible"],
    ["sideways scrolling", `<div style="width: 900px">Wide</div>`, "scrolls sideways by"],
    [
      "overlapping controls",
      `<button style="position: absolute; top: 10px; left: 10px; width: 90px">Save</button>
       <button style="position: absolute; top: 10px; left: 40px; width: 90px">Cancel</button>`,
      "Possible overlap",
    ],
    [
      "cut-off text",
      `<p style="overflow: hidden; white-space: nowrap; width: 40px">A label wider than its box</p>`,
      "Possible clipped text",
    ],
    [
      "zero-size text",
      `<p>Visible</p><span style="display: inline-block; width: 0; overflow: hidden">Gone</span>`,
      "has zero width",
    ],
    ["a hard-coded colour", `<p style="color: #ff0000">Red</p>`, "Hard-coded colour"],
    [
      "old chart colour syntax",
      `<svg width="40" height="40"><rect width="20" height="20" fill="hsl(var(--chart-1))" /></svg>`,
      "Old chart colour syntax",
    ],
    [
      "a chart with no height",
      `<p>Sales</p><div class="recharts-responsive-container" style="height: 0"><svg></svg></div>`,
      "has no height",
    ],
  ])("flags %s", async (_name, body, warning) => {
    expect(await warningsFor(body)).toEqual(
      expect.arrayContaining([expect.stringContaining(warning)]),
    );
  });
});
