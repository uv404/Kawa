import type { PluginBrandInfo, PluginInfo } from "@t3tools/contracts";

/** The plugin Tonicode ships and seeds; its brand is on for a device that has not chosen. */
export const DEFAULT_INSTALLED_BRAND_PLUGIN_ID = "kawa";
/** The device chose the built-in brand: today's name, logo and theme. */
export const DEFAULT_BRAND_CHOICE = "default";

export interface BrandOption {
  readonly pluginId: string;
  readonly revision: string;
  readonly brand: PluginBrandInfo;
}

/** Brands a device can pick: kept plugins that are on, outside safe mode. */
export function brandOptions(plugins: ReadonlyArray<PluginInfo>): ReadonlyArray<BrandOption> {
  return plugins.flatMap((plugin) =>
    plugin.brand !== undefined &&
    !plugin.disabled &&
    !plugin.safeMode &&
    plugin.draftThreadId === undefined
      ? [{ pluginId: plugin.id, revision: plugin.revision, brand: plugin.brand }]
      : [],
  );
}

/**
 * The brand this device shows, or null for the built-in one. `choice` is the device's saved
 * pick: a plugin id, `DEFAULT_BRAND_CHOICE`, or null when it never picked. Only the shipped
 * brand turns on by itself, so installing another brand plugin never rebrands a device.
 */
export function resolveActiveBrand(input: {
  readonly plugins: ReadonlyArray<PluginInfo>;
  readonly choice: string | null;
}): BrandOption | null {
  const options = brandOptions(input.plugins);
  const wanted = input.choice ?? DEFAULT_INSTALLED_BRAND_PLUGIN_ID;
  return options.find((option) => option.pluginId === wanted) ?? null;
}

type BrandVocabulary = NonNullable<PluginBrandInfo["vocabulary"]>;
export type BrandNounTerm = "agent" | "subagent" | "project" | "thread" | "worktree" | "merge";
export type BrandTextTerm = Exclude<keyof BrandVocabulary, BrandNounTerm | "locales">;

function localizedVocabulary(vocabulary: BrandVocabulary | undefined, locale: string) {
  return { ...vocabulary?.locales?.[locale.split("-")[0]!], ...vocabulary?.locales?.[locale] };
}

export function resolveBrandText(
  brand: PluginBrandInfo | undefined,
  term: BrandTextTerm,
  locale: string,
  fallback: string,
): string {
  return (
    localizedVocabulary(brand?.vocabulary, locale)?.[term] ?? brand?.vocabulary?.[term] ?? fallback
  );
}

export function resolveBrandNoun(
  brand: PluginBrandInfo | undefined,
  term: BrandNounTerm,
  locale: string,
  fallback: string,
  count?: number,
): string {
  const vocabulary = brand?.vocabulary;
  const localized = {
    ...vocabulary?.locales?.[locale.split("-")[0]!]?.[term],
    ...vocabulary?.locales?.[locale]?.[term],
  };
  const defaults = vocabulary?.[term];
  const form = count === undefined ? "other" : new Intl.PluralRules(locale).select(count);
  const label = count === 0 ? (localized?.zero ?? defaults?.zero) : undefined;
  return (
    label ??
    localized?.[form] ??
    defaults?.[form] ??
    (form === "one" ? undefined : localized?.other) ??
    (form === "one" ? undefined : defaults?.other) ??
    fallback
  );
}
