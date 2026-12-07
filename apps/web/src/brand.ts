import { useAtomValue } from "@effect/atom-react";
import {
  EnvironmentThemeFile,
  type EnvironmentId,
  type EnvironmentTheme,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useLocale } from "gt-react";
import { AsyncResult, Atom } from "effect/reactivity";

import { DEFAULT_SANS_FONT_STACK } from "./appearanceFonts";
import {
  resolveBrandNoun,
  resolveBrandText,
  type BrandNounTerm,
  type BrandTextTerm,
  type BrandOption,
  brandOptions,
  DEFAULT_INSTALLED_BRAND_PLUGIN_ID,
  resolveActiveBrand,
} from "./brand.logic";
import { formatAppDisplayName } from "./branding.logic";
import { APP_BASE_NAME, APP_DISPLAY_NAME, APP_STAGE_LABEL } from "./branding";
import { fetchPluginBrandFile } from "./components/plugins/pluginViews";
import { setBrandDefaultTheme } from "./hooks/useTheme";
import { appAtomRegistry, subscribeAtomChanges } from "./rpc/atomRegistry";
import { pluginEnvironment } from "./state/plugins";
import { localEnvironmentIdAtom, primaryEnvironmentIdAtom } from "./state/primaryEnvironment";
import { brandThemesAtom } from "./themePalette";

const BRAND_CHOICE_STORAGE_KEY = "t3code:brand";
// The last active brand, so the next start paints its name, logo and theme before connecting.
const ACTIVE_BRAND_STORAGE_KEY = "t3code:active-brand:v1";

/** A brand ready to show: its logo and favicon as data URLs, its theme published. */
export interface LoadedBrand {
  readonly pluginId: string;
  readonly revision: string;
  readonly name: string;
  readonly logo: string;
  readonly favicon: string;
  readonly themeId: string;
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readCachedBrand(): LoadedBrand | null {
  try {
    if (readStorage(BRAND_CHOICE_STORAGE_KEY) === "default") return null;
    const value = JSON.parse(readStorage(ACTIVE_BRAND_STORAGE_KEY) ?? "null") as unknown;
    if (value === null || typeof value !== "object") return null;
    const brand = value as Record<string, unknown>;
    return ["pluginId", "revision", "name", "logo", "favicon", "themeId"].every(
      (key) => typeof brand[key] === "string",
    )
      ? (value as LoadedBrand)
      : null;
  } catch {
    return null;
  }
}

function writeCachedBrand(brand: LoadedBrand | null): void {
  try {
    if (brand === null) window.localStorage.removeItem(ACTIVE_BRAND_STORAGE_KEY);
    else window.localStorage.setItem(ACTIVE_BRAND_STORAGE_KEY, JSON.stringify(brand));
  } catch {
    // Without the copy the next start shows the default brand until the plugin list arrives.
  }
}

/** This device's pick: a plugin id, `DEFAULT_BRAND_CHOICE`, or null when it never picked. */
export const brandChoiceAtom = Atom.make<string | null>(
  typeof window === "undefined" ? null : readStorage(BRAND_CHOICE_STORAGE_KEY),
).pipe(Atom.keepAlive, Atom.withLabel("web-brand-choice"));

/** Saves the device's brand pick; null forgets it, so the shipped brand applies again. */
export function setBrandChoice(choice: string | null): boolean {
  try {
    if (choice === null) window.localStorage.removeItem(BRAND_CHOICE_STORAGE_KEY);
    else window.localStorage.setItem(BRAND_CHOICE_STORAGE_KEY, choice);
  } catch {
    return false;
  }
  appAtomRegistry.set(brandChoiceAtom, choice);
  return true;
}

// Brands come from the plugins of the environment that serves themes, so they behave like themes.
const brandPluginsAtom = Atom.make((get) => {
  const environmentId = get(localEnvironmentIdAtom);
  if (environmentId === null) return null;
  const plugins = get(pluginEnvironment.list({ environmentId, input: {} }));
  return AsyncResult.isSuccess(plugins) ? plugins.value : null;
}).pipe(Atom.withLabel("web-brand-plugins"));

const NO_BRAND_OPTIONS: ReadonlyArray<BrandOption> = [];

export const brandOptionsAtom = Atom.make((get) => {
  const plugins = get(brandPluginsAtom);
  return plugins === null ? NO_BRAND_OPTIONS : brandOptions(plugins);
}).pipe(Atom.withLabel("web-brand-options"));

/** The shipped brand plugin was deleted from the environment, so Settings offers it back. */
export const bundledBrandMissingAtom = Atom.make((get) => {
  const plugins = get(brandPluginsAtom);
  return plugins !== null && !plugins.some((p) => p.id === DEFAULT_INSTALLED_BRAND_PLUGIN_ID);
}).pipe(Atom.withLabel("web-bundled-brand-missing"));

// Undefined until the plugin list arrives, so a start keeps the cached brand meanwhile.
const activeBrandOptionAtom = Atom.make((get): BrandOption | null | undefined => {
  const plugins = get(brandPluginsAtom);
  return plugins === null
    ? undefined
    : resolveActiveBrand({ plugins, choice: get(brandChoiceAtom) });
}).pipe(Atom.withLabel("web-active-brand-option"));

export function useBrandPluralLabel(term: BrandNounTerm, fallback: string): string {
  const activeBrand = useAtomValue(activeBrandOptionAtom);
  const locale = useLocale();
  return resolveBrandNoun(activeBrand?.brand, term, locale, fallback);
}

export function useBrandText(term: BrandTextTerm | null, fallback: string): string {
  const activeBrand = useAtomValue(activeBrandOptionAtom);
  const locale = useLocale();
  return term === null ? fallback : resolveBrandText(activeBrand?.brand, term, locale, fallback);
}

export const loadedBrandAtom = Atom.make<LoadedBrand | null>(
  typeof window === "undefined" ? null : readCachedBrand(),
).pipe(Atom.keepAlive, Atom.withLabel("web-loaded-brand"));

export function appNamesOf(brand: LoadedBrand | null) {
  return brand === null
    ? { baseName: APP_BASE_NAME, displayName: APP_DISPLAY_NAME }
    : {
        baseName: brand.name,
        displayName: formatAppDisplayName({ baseName: brand.name, stageLabel: APP_STAGE_LABEL }),
      };
}

export const useActiveBrand = () => useAtomValue(loadedBrandAtom);
/** The in-window app name: the active brand's, or the build's. The desktop shell keeps the OS name. */
export const useAppNames = () => appNamesOf(useActiveBrand());

const decodeThemeFile = Schema.decodeUnknownSync(Schema.fromJsonString(EnvironmentThemeFile));

const dataUrlOf = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

let brandFonts: ReadonlyArray<FontFace> = [];
const BRAND_FONT_STYLE_ID = "t3-brand-fonts";

// Font faces from bytes, not URLs: no fetch, so the desktop CSP and airgapped machines both allow it.
async function applyBrandFonts(
  environmentId: EnvironmentId | null,
  option: BrandOption | null,
  isCurrent: () => boolean,
): Promise<void> {
  for (const face of brandFonts) document.fonts.delete(face);
  brandFonts = [];
  document.getElementById(BRAND_FONT_STYLE_ID)?.remove();
  if (option === null || option.brand.fonts.length === 0) return;
  const faces = await Promise.all(
    option.brand.fonts.map(async (font) => {
      const blob = await fetchPluginBrandFile(environmentId, font.url);
      const face = new FontFace(font.family, await blob.arrayBuffer(), {
        ...(font.weight === undefined ? {} : { weight: String(font.weight) }),
        ...(font.style === undefined ? {} : { style: font.style }),
        display: "swap",
      });
      return face.load();
    }),
  );
  if (!isCurrent()) return;
  for (const face of faces) document.fonts.add(face);
  brandFonts = faces;
  const families = [...new Set(option.brand.fonts.map((font) => font.family))]
    .map((family) => `"${family.replaceAll('"', "")}"`)
    .join(", ");
  const style = document.createElement("style");
  style.id = BRAND_FONT_STYLE_ID;
  // A stylesheet rule, so the user's own font choice (an inline style on :root) still wins.
  style.textContent = `:root { --font-sans: ${families}, ${DEFAULT_SANS_FONT_STACK}; }`;
  document.head.append(style);
}

async function loadBrand(
  environmentId: EnvironmentId | null,
  option: BrandOption,
  isCurrent: () => boolean,
): Promise<LoadedBrand> {
  const fetchFile = (url: string) => fetchPluginBrandFile(environmentId, url);
  const loadTheme = (id: string, url: string) =>
    fetchFile(url)
      .then((blob) => blob.text())
      .then((text): EnvironmentTheme => ({ id, ...decodeThemeFile(text) }));
  const [logo, favicon, theme, ...moreThemes] = await Promise.all([
    fetchFile(option.brand.logoUrl).then(dataUrlOf),
    option.brand.faviconUrl === option.brand.logoUrl
      ? null
      : fetchFile(option.brand.faviconUrl).then(dataUrlOf),
    loadTheme(option.pluginId, option.brand.themeUrl),
    ...(option.brand.themes ?? []).map((extra) => loadTheme(extra.id, extra.url)),
  ]);
  if (isCurrent()) appAtomRegistry.set(brandThemesAtom, [theme, ...moreThemes]);
  return {
    pluginId: option.pluginId,
    revision: option.revision,
    name: option.brand.name,
    logo,
    favicon: favicon ?? logo,
    themeId: theme.id,
  };
}

const ICON_SELECTOR = 'link[rel="icon"]';

function applyFavicon(brand: LoadedBrand | null): void {
  for (const link of document.querySelectorAll<HTMLLinkElement>(ICON_SELECTOR)) {
    link.dataset.defaultHref ??= link.getAttribute("href") ?? "";
    if (brand === null) link.setAttribute("href", link.dataset.defaultHref);
    else link.setAttribute("href", brand.favicon);
  }
}

function showBrand(brand: LoadedBrand | null): void {
  appAtomRegistry.set(loadedBrandAtom, brand);
  writeCachedBrand(brand);
  if (brand === null) appAtomRegistry.set(brandThemesAtom, []);
  setBrandDefaultTheme(brand?.themeId ?? null);
  applyFavicon(brand);
}

/**
 * Follows the active brand: loads its files from the plugin, publishes its theme, and swaps
 * the in-window name, logo, favicon and fonts. Safe mode or the plugin turning off falls back
 * to the default brand at once.
 */
export function startBrandSync(): () => void {
  const cached = appAtomRegistry.get(loadedBrandAtom);
  setBrandDefaultTheme(cached?.themeId ?? null);
  applyFavicon(cached);
  let generation = 0;
  // The plugin list is pushed again on any plugin's change; reload only when the brand changed.
  let syncedKey: string | null | undefined;
  const sync = (option: BrandOption | null | undefined) => {
    if (option === undefined) return;
    const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
    const key = option === null ? null : `${environmentId}:${option.pluginId}@${option.revision}`;
    if (key === syncedKey) return;
    syncedKey = key;
    const run = ++generation;
    const isCurrent = () => run === generation;
    // The primary environment is reached over HTTP; others through the connection.
    const target =
      environmentId === appAtomRegistry.get(primaryEnvironmentIdAtom) ? null : environmentId;
    void applyBrandFonts(target, option, isCurrent).catch((error: unknown) => {
      console.warn("Could not load the brand fonts", error);
    });
    if (option === null) {
      showBrand(null);
      return;
    }
    void loadBrand(target, option, isCurrent).then(
      (brand) => {
        if (run === generation) showBrand(brand);
      },
      (error: unknown) => {
        if (run !== generation) return;
        console.warn(`Could not load the ${option.brand.name} brand`, error);
        generation++;
        void applyBrandFonts(null, null, () => false);
        showBrand(null);
      },
    );
  };
  const unsubscribe = subscribeAtomChanges(activeBrandOptionAtom, sync);
  sync(appAtomRegistry.get(activeBrandOptionAtom));
  return () => {
    generation++;
    unsubscribe();
    void applyBrandFonts(null, null, () => false);
  };
}
