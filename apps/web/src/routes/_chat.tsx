import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { Button } from "../components/ui/button";
import { T } from "gt-react";
import { lazy, Suspense, useState } from "react";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { SidebarInset } from "../components/ui/sidebar";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { retainThreadFindForRoute } from "../components/chat/threadFindStore";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";

const SpatialThreadWorkspace = lazy(() =>
  import("../components/SpatialThreadWorkspace").then((module) => ({
    default: module.SpatialThreadWorkspace,
  })),
);

function ChatRouteLayout() {
  // Render both routes here so draft promotion keeps the same ChatView mounted.
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const [spatial, setSpatial] = useState(() => {
    try {
      return localStorage.getItem("kawa.spatial.enabled") === "true";
    } catch {
      return false;
    }
  });
  const setLayout = (enabled: boolean) => {
    setSpatial(enabled);
    try {
      localStorage.setItem("kawa.spatial.enabled", String(enabled));
    } catch {
      /* Storage may be unavailable. */
    }
  };
  return (
    <>
      {shownTarget?.kind === "server" && !modalOpen ? (
        <ThreadLinkPrompt threadRef={shownTarget.threadRef} />
      ) : null}
      {spatial && (shownTarget || !modalOpen) ? (
        shownTarget ? (
          <Suspense fallback={<SidebarInset className="h-dvh" />}>
            <SpatialThreadWorkspace
              target={shownTarget}
              background={modalOpen}
              onExit={() => setLayout(false)}
            />
          </Suspense>
        ) : (
          <Outlet />
        )
      ) : shownTarget ? (
        <ThreadRouteView target={shownTarget} background={modalOpen} />
      ) : modalOpen ? (
        <SidebarInset className="h-dvh" />
      ) : (
        <Outlet />
      )}
      {!spatial && shownTarget && !modalOpen ? (
        <Button
          className="fixed right-3 bottom-3 z-40"
          size="xs"
          variant="outline"
          onClick={() => setLayout(true)}
        >
          <T>Spatial workspace</T>
        </Button>
      ) : null}
      {modalOpen ? <Outlet /> : null}
      <GlobalVoiceInputIndicator hidden={modalOpen} />
    </>
  );
}

export const Route = createFileRoute("/_chat")({
  beforeLoad: async ({ context, location }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
    return { appModalPage: isAppModalPage(location.pathname) };
  },
  component: ChatRouteLayout,
  // Every match carries the whole location's params, so this layout sees the thread route's too.
  onEnter: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onStay: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onLeave: () => retainThreadFindForRoute({ modalPage: false, threadRef: null }),
});

function retainThreadFindForRouteMatch(
  modalPage: boolean,
  params: Partial<Record<"environmentId" | "threadId", string>>,
) {
  const target = resolveThreadRouteTarget(params);
  retainThreadFindForRoute({
    modalPage,
    threadRef: target?.kind === "server" ? target.threadRef : null,
  });
}
