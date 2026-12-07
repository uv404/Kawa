import {
  EnvironmentThemeFile,
  type PluginBrandInfo,
  type PluginPreviewInput,
  type PluginViewPlacement,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  applyThemeColorPreview,
  getThemeColorsForMode,
  publishedThemeDefinitions,
} from "../../themePalette";
import { DEFAULT_SANS_FONT_STACK } from "../../appearanceFonts";
import { Suspense, use } from "react";
import { createRoot } from "react-dom/client";

import { I18nProvider } from "~/i18n/I18nProvider";
import { startI18n } from "~/i18n/runtime";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";

import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { fetchPluginFile, pluginViewLoad, type PluginCall } from "./pluginViews";

const decodeBrandTheme = Schema.decodeSync(Schema.fromJsonString(EnvironmentThemeFile));

declare global {
  var __tonicodePluginPreviewBrand: PluginBrandInfo | undefined;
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
          {globalThis.__tonicodePluginPreviewBrand ? (
            <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
              <img
                src={globalThis.__tonicodePluginPreviewBrand.logoUrl}
                alt=""
                width={20}
                height={20}
              />
              <span className="font-semibold">{globalThis.__tonicodePluginPreviewBrand.name}</span>
            </header>
          ) : null}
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

async function prepareBrandPreview(input: PluginPreviewInput) {
  const brand = globalThis.__tonicodePluginPreviewBrand;
  if (brand === undefined) return;
  const themeResponse = await fetch(brand.themeUrl);
  if (!themeResponse.ok) throw new Error("The brand theme could not be loaded.");
  const theme = decodeBrandTheme(await themeResponse.text());
  const definition = publishedThemeDefinitions([{ id: "plugin-brand-preview", ...theme }])[0];
  if (!definition) throw new Error("The brand theme has no usable colors.");
  const appearance = input.appearance ?? definition.appearance;
  applyThemeColorPreview(
    getThemeColorsForMode(definition, appearance) ?? definition.colors,
    appearance,
    definition.syntax,
    definition.css,
  );
  const faces = await Promise.all(
    brand.fonts.map(async (font) => {
      const response = await fetch(font.url);
      if (!response.ok) throw new Error("A brand font could not be loaded.");
      const face = new FontFace(font.family, await response.arrayBuffer(), {
        ...(font.weight === undefined ? {} : { weight: String(font.weight) }),
        ...(font.style === undefined ? {} : { style: font.style }),
      });
      return face.load();
    }),
  );
  for (const face of faces) document.fonts.add(face);
  if (brand.fonts.length > 0) {
    const families = [...new Set(brand.fonts.map((font) => JSON.stringify(font.family)))].join(
      ", ",
    );
    document.documentElement.style.setProperty(
      "--font-sans",
      `${families}, ${DEFAULT_SANS_FONT_STACK}`,
    );
  }
  document.title = brand.name;
}

export function mountPluginPreview(input: PluginPreviewInput) {
  globalThis.__tonicodePluginPreview = input;
  const container = document.getElementById("root");
  if (!container) throw new Error("Plugin preview mount point is missing.");
  startI18n();
  const root = createRoot(container, {
    onCaughtError: (error) =>
      void globalThis.__tonicodePreviewViewError?.(
        error instanceof Error ? error.message : String(error),
      ),
  });
  void prepareBrandPreview(input).then(
    () => root.render(<PluginPreviewPage {...input} />),
    (error: unknown) =>
      root.render(
        <p data-plugin-preview-ready data-plugin-preview-load-error>
          {error instanceof Error ? error.message : String(error)}
        </p>,
      ),
  );
}
