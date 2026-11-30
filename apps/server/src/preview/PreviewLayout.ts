import type { Page } from "playwright-core";

// The server has no DOM types. Run this read-only probe in the tab or the plugin's preview root.
export const inspectPreviewLayout = (page: Page, rootSelector?: string) =>
  page.evaluate<string[] | undefined>(`((selector) => {
    const root = selector ? document.querySelector(selector) : document.body;
    if (!root) return undefined;

    const warnings = new Set();
    const limit = 8;
    const tolerance = 2;
    const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const styles = new WeakMap();
    const styleOf = (element) => {
      if (!styles.has(element)) styles.set(element, getComputedStyle(element));
      return styles.get(element);
    };
    const label = (element, rect) =>
      "<" + element.localName.slice(0, 48) + "> at (" + Math.round(rect.left) + ", " + Math.round(rect.top) + ")";
    const overflowRoot = selector ? root : document.scrollingElement;
    if (overflowRoot && overflowRoot.clientWidth > 0 &&
        (!selector || !/^(auto|scroll)$/.test(styleOf(root).overflowX))) {
      const excess = overflowRoot.scrollWidth - overflowRoot.clientWidth;
      if (excess > tolerance) {
        warnings.add((selector ? "Preview root" : "Page") + " overflows horizontally by " + excess + " px.");
      }
    }

    const intersect = (a, b) => ({
      left: Math.max(a.left, b.left),
      top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right),
      bottom: Math.min(a.bottom, b.bottom),
    });
    const hasArea = (rect) => rect.right - rect.left > tolerance && rect.bottom - rect.top > tolerance;
    const boxes = [];
    const readBox = (element, rect, isText) => {
      let visible = intersect(rect, viewport);
      if (!hasArea(visible)) return;

      let clippedBy;
      const overlay = element.closest("dialog, [role=dialog], [popover]");
      for (let parent = element; parent; parent = parent.parentElement) {
        const style = styleOf(parent);
        const clipsX = style.overflowX !== "visible" && parent.clientWidth > 0;
        const clipsY = style.overflowY !== "visible" && parent.clientHeight > 0;
        if (clipsX || clipsY) {
          const bounds = parent.getBoundingClientRect();
          const left = bounds.left + parent.clientLeft;
          const top = bounds.top + parent.clientTop;
          const clip = {
            left: clipsX ? left : -Infinity,
            right: clipsX ? left + parent.clientWidth : Infinity,
            top: clipsY ? top : -Infinity,
            bottom: clipsY ? top + parent.clientHeight : Infinity,
          };
          if (isText && style.textOverflow !== "ellipsis" && !(parseInt(style.webkitLineClamp, 10) > 0)) {
            const croppedX = /^(hidden|clip)$/.test(style.overflowX) &&
              (visible.left < clip.left - tolerance || visible.right > clip.right + tolerance);
            const croppedY = /^(hidden|clip)$/.test(style.overflowY) &&
              (visible.top < clip.top - tolerance || visible.bottom > clip.bottom + tolerance);
            if (croppedX || croppedY) clippedBy ??= label(parent, bounds);
          }
          visible = intersect(visible, clip);
          if (!hasArea(visible)) return;
        }
        if (parent === root || parent === overlay) break;
      }
      if (clippedBy) warnings.add("Possible clipped text in " + label(element, rect) + " by " + clippedBy + ".");
      for (const other of boxes) {
        if (other.overlay !== overlay || element.contains(other.element) || other.element.contains(element)) continue;
        const overlap = intersect(visible, other.visible);
        if (hasArea(overlap) && overlap.bottom - overlap.top >=
            Math.min(visible.bottom - visible.top, other.visible.bottom - other.visible.top) / 2) {
          warnings.add("Possible overlap between " + label(other.element, other.rect) + " and " + label(element, rect) + ".");
          break;
        }
      }
      boxes.push({ element, overlay, rect, visible });
    };

    // Bound the DOM walk and comparisons even on pages with large or virtualized lists.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const isVisible = (element) => element?.checkVisibility({
      opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true,
    });
    for (let i = 0; i < 2500 && boxes.length < 160 && warnings.size < limit; i++) {
      const node = walker.nextNode();
      if (!node) break;
      if (node.nodeType === Node.TEXT_NODE && node.data.trim() && isVisible(node.parentElement)) {
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          readBox(node.parentElement, rect, true);
          if (boxes.length >= 160 || warnings.size >= limit) break;
        }
      } else if (node instanceof HTMLElement && node.matches("input, select, textarea, button, [role=switch]") &&
                 isVisible(node)) {
        readBox(node, node.getBoundingClientRect(), false);
      }
    }
    return [...warnings].slice(0, limit);
  })(${JSON.stringify(rootSelector)})`);
