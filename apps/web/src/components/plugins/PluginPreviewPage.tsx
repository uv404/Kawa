import type { PluginPreviewInput, PluginViewPlacement } from "@t3tools/contracts";
import { Suspense, use } from "react";
import { createRoot } from "react-dom/client";

import { I18nProvider } from "~/i18n/I18nProvider";
import { startI18n } from "~/i18n/runtime";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";

import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { fetchPluginFile, pluginViewLoad, type PluginCall } from "./pluginViews";

declare global {
  var __tonicodePluginPreview: PluginPreviewInput | undefined;
  var __tonicodePreviewPending: number | undefined;
  var __tonicodePreviewCall:
    | ((
        method: string,
        input?: unknown,
      ) => Promise<{ ok: true; value: unknown } | { ok: false; error: string }>)
    | undefined;
  var __tonicodePreviewViewError: ((message: string) => Promise<void>) | undefined;
}

const call: PluginCall = async (method, input) => {
  const invoke = globalThis.__tonicodePreviewCall;
  if (!invoke) throw new Error("Plugin preview call binding is unavailable.");
  globalThis.__tonicodePreviewPending = (globalThis.__tonicodePreviewPending ?? 0) + 1;
  try {
    const result = await invoke(method, input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  } finally {
    globalThis.__tonicodePreviewPending--;
  }
};

function PreviewView({ pluginId, viewId }: PluginPreviewInput) {
  const result = use(pluginViewLoad(null, pluginId, viewId, "preview"));
  if (!result.ok) {
    return (
      <p data-plugin-preview-ready data-plugin-preview-load-error>
        {result.error}
      </p>
    );
  }
  const View = result.View;
  return (
    <>
      <View call={call} fetchFile={(url) => fetchPluginFile(null, pluginId, url)} />
      <span hidden data-plugin-preview-ready />
    </>
  );
}

const placementClasses: Record<PluginViewPlacement, string> = {
  chat: "overflow-auto bg-background",
  "side-panel": "overflow-auto bg-background",
  page: "overflow-auto bg-background",
  "home-widget": "overflow-hidden bg-card text-card-foreground",
  "status-item": "overflow-hidden bg-sidebar text-sidebar-foreground",
};

function PluginPreviewPage(input: PluginPreviewInput) {
  return (
    <I18nProvider>
      <AppAtomRegistryProvider>
        <main
          data-plugin-preview-root
          data-placement={input.placement}
          data-tonicode-plugin={input.pluginId}
          className={`flex h-dvh w-dvw min-h-0 flex-col text-foreground ${placementClasses[input.placement]}`}
        >
          <RenderErrorBoundary fallback={<span hidden data-plugin-preview-ready />}>
            <Suspense>
              <PreviewView {...input} />
            </Suspense>
          </RenderErrorBoundary>
        </main>
      </AppAtomRegistryProvider>
    </I18nProvider>
  );
}

export function mountPluginPreview(input: PluginPreviewInput) {
  const container = document.getElementById("root");
  if (!container) throw new Error("Plugin preview mount point is missing.");
  startI18n();
  createRoot(container, {
    onCaughtError: (error) =>
      void globalThis.__tonicodePreviewViewError?.(
        error instanceof Error ? error.message : String(error),
      ),
  }).render(<PluginPreviewPage {...input} />);
}
