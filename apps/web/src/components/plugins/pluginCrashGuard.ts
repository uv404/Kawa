import { Atom } from "effect/reactivity";

// Set while plugin views are open and cleared when the page closes normally. A view stuck in a loop
// freezes the window before `pagehide` can run, so the key survives a freeze or crash.
const VIEWS_OPEN_KEY = "tonicode:plugin-views-open";

const readMarker = () => {
  try {
    return localStorage.getItem(VIEWS_OPEN_KEY) !== null;
  } catch {
    return false;
  }
};

/** Forgets the last start, once the user answered the offer. */
export const forgetPluginCrash = () => {
  try {
    localStorage.removeItem(VIEWS_OPEN_KEY);
  } catch {
    // Storage blocked: there is nothing to clear.
  }
};

/**
 * True after a start that ended while plugin views were open. Views wait while it is true: through
 * the offer, and after the user picks safe mode until they turn safe mode off here.
 */
export const pluginCrashOfferAtom = Atom.make(readMarker());

let marked = false;

/** Called when a plugin view mounts; marks this start until the page closes normally. */
export function markPluginViewsOpen() {
  if (marked) return;
  marked = true;
  try {
    localStorage.setItem(VIEWS_OPEN_KEY, "1");
  } catch {
    return;
  }
  window.addEventListener("pagehide", forgetPluginCrash);
}
