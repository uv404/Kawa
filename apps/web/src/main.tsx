import { PLUGIN_PREVIEW_PATH } from "@t3tools/contracts";
import React from "react";
import ReactDOM from "react-dom/client";

import "@fontsource-variable/inter";
import "./index.css";

import { trackKeyboardLayout } from "./keyboardLayout";
import { hasCloudPublicConfig } from "./cloud/publicConfig";
import { isElectron } from "./env";
import { startAppServices } from "./appInit";
import { AppRoot } from "./AppRoot";
import { whenLocaleReady } from "./i18n/runtime";
import { chunkLoadState } from "./lib/chunkReloadGuard";

function startApp() {
  const stopTrackingKeyboardLayout = trackKeyboardLayout();
  import.meta.hot?.dispose(stopTrackingKeyboardLayout);

  const router = startAppServices();

  const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;

  const app = <AppRoot router={router} />;

  // Split by runtime to keep Clerk out of local startup and clerk-js out of browser builds.
  const managedAuthShellModule =
    clerkPublishableKey && hasCloudPublicConfig()
      ? isElectron
        ? import("./components/clerk/ElectronManagedAuthShell")
        : import("./components/clerk/BrowserManagedAuthShell")
      : null;

  return Promise.all([
    managedAuthShellModule?.then((module) => module.default) ?? null,
    // Chained so settings have usually hydrated; English resolves without a chunk load.
    router.load().then(whenLocaleReady),
  ])
    .then(([ManagedAuthShell]) => {
      // Route chunk failures resolve router.load() and surface later through the error boundary.
      if (chunkLoadState.reloadScheduled) return;
      ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
        <React.StrictMode>
          {ManagedAuthShell && clerkPublishableKey ? (
            <ManagedAuthShell publishableKey={clerkPublishableKey}>{app}</ManagedAuthShell>
          ) : (
            app
          )}
        </React.StrictMode>,
      );
    })
    .catch((error: unknown) => {
      if (chunkLoadState.reloadScheduled) return;
      throw error;
    });
}

const preview = globalThis.__tonicodePluginPreview;
export const startup =
  preview && window.location.pathname === PLUGIN_PREVIEW_PATH
    ? import("./components/plugins/PluginPreviewPage").then(({ mountPluginPreview }) =>
        mountPluginPreview(preview),
      )
    : startApp();
