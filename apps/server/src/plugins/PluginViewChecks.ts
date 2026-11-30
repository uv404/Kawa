import type { Page } from "playwright-core";

/**
 * Problems in a rendered plugin view that `inspectPreviewLayout` does not look for, as text: an
 * empty view, sideways scrolling, zero-size content, colours that ignore the theme, shadcn's pre-v4 chart colour
 * syntax, and charts with no height. The server has no DOM types, so the probe is a string.
 */
export const inspectPluginView = (page: Page, rootSelector: string) =>
  page.evaluate<string[] | undefined>(`((selector) => {
    const root = document.querySelector(selector);
    if (!root) return undefined;
    const warnings = new Set();
    const limit = 8;
    const label = (element) => {
      const rect = element.getBoundingClientRect();
      return "<" + element.localName.slice(0, 48) + "> at (" + Math.round(rect.left) + ", " + Math.round(rect.top) + ")";
    };
    const elements = [...root.querySelectorAll("*")].slice(0, 2500);
    const shown = (element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });

    const hasContent = elements.some((element) =>
      shown(element) && (element.matches("svg, canvas, img, video, input, button, select, textarea") ||
        [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim())));
    if (!hasContent) warnings.add("The view rendered nothing visible. It must render with no input and while data loads.");
    // inspectPreviewLayout skips a root that scrolls on purpose; a view that scrolls sideways
    // in a side panel or chat is still a layout bug.
    const sideways = root.scrollWidth - root.clientWidth;
    if (/^(auto|scroll)$/.test(getComputedStyle(root).overflowX) && sideways > 2) {
      warnings.add("The view scrolls sideways by " + sideways + " px at this width.");
    }

    // Charts first: a chart without height is reported once, not as each zero-size part.
    const charts = elements.filter((element) =>
      element.matches(".recharts-responsive-container, .recharts-wrapper, [data-chart]"));
    const flatCharts = new Set();
    for (const chart of charts) {
      if (chart.getBoundingClientRect().height < 1 && ![...flatCharts].some((flat) => flat.contains(chart))) {
        flatCharts.add(chart);
        warnings.add("Chart " + label(chart) + " has no height. Give its container a height, such as className=\\"h-64\\".");
      }
    }

    for (const element of elements) {
      if (warnings.size >= limit) break;
      if ([...flatCharts].some((flat) => flat.contains(element))) continue;
      const text = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
      const rect = element.getBoundingClientRect();
      if (text && getComputedStyle(element).display !== "none" && (rect.width < 1 || rect.height < 1)) {
        warnings.add("Text in " + label(element) + " has zero " + (rect.width < 1 ? "width" : "height") + ".");
      }
      const painted = [element.getAttribute("style"), element.getAttribute("fill"), element.getAttribute("stroke")]
        .filter(Boolean).join(" ");
      if (/hsl\\(\\s*var\\(/i.test(painted)) {
        warnings.add("Old chart colour syntax hsl(var(--…)) in " + label(element) + ". Use var(--chart-1) or var(--color-<key>).");
      } else if (/#[0-9a-f]{3,8}\\b|\\b(?:rgba?|hsla?|oklch|oklab)\\(/i.test(painted.replace(/var\\([^)]*\\)/g, ""))) {
        warnings.add("Hard-coded colour in " + label(element) + ". Use theme classes or var(--…) tokens so light and dark both work.");
      }
    }
    return [...warnings].slice(0, limit);
  })(${JSON.stringify(rootSelector)})`);
