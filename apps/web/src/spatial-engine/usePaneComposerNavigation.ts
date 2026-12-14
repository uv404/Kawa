import { useOnirigiriPaneInteractive } from "@riteofstring/onirigiri";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { ChatComposerHandle } from "~/components/chat/ChatComposer";
import { COMPOSER_NAVIGATION } from "./composerNavigation";

export function usePaneComposerNavigation(
  focused: boolean,
  composerRef: RefObject<Pick<ChatComposerHandle, "focusAtEnd"> | null>,
) {
  const interactive = useOnirigiriPaneInteractive();
  const focusOnArrival = useRef(false);
  const [requested, setRequested] = useState(0);
  const requestComposerFocus = useEffectEvent(() => {
    focusOnArrival.current = true;
    if (focused) setRequested((count) => count + 1);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks keyboard arrival intent and clears it on pointer or explicit focus changes
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const editing =
        event.target instanceof Element &&
        event.target.closest('[contenteditable="true"], input, textarea, select');
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.key.startsWith("Arrow") &&
        !editing
      ) {
        focusOnArrival.current = true;
      } else if (event.key === "Tab" || event.key === "Escape") {
        focusOnArrival.current = false;
      }
    };
    const cancel = () => {
      focusOnArrival.current = false;
    };
    const composerNavigation = () => requestComposerFocus();
    window.addEventListener(COMPOSER_NAVIGATION, composerNavigation);
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", cancel, true);
    return () => {
      window.removeEventListener(COMPOSER_NAVIGATION, composerNavigation);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", cancel, true);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores composer focus after Onirigiri makes the destination interactive
  useEffect(() => {
    if (!focused || !interactive || !focusOnArrival.current) return;
    const frame = window.requestAnimationFrame(() => {
      if (!focusOnArrival.current || !composerRef.current) return;
      focusOnArrival.current = false;
      composerRef.current.focusAtEnd();
    });
    return () => window.cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- navigation can request focus again without changing the selected pane
  }, [composerRef, focused, interactive, requested]);
}
