import type { PluginInfo } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_BRAND_CHOICE,
  resolveActiveBrand,
  resolveBrandNoun,
  resolveBrandText,
} from "./brand.logic";

const brandPlugin = (id: string, extra: Partial<PluginInfo> = {}): PluginInfo => ({
  id,
  revision: "r1",
  brand: {
    name: id,
    logoUrl: `/api/plugins/${id}/brand/logo.svg`,
    faviconUrl: `/api/plugins/${id}/brand/logo.svg`,
    themeUrl: `/api/plugins/${id}/brand/theme.json`,
    fonts: [],
  },
  ...extra,
});

const kawa = brandPlugin("kawa");
const sunset = brandPlugin("sunset");

describe("resolveActiveBrand", () => {
  it.each([
    ["no choice and Kawa installed: Kawa", [kawa], null, "kawa"],
    ["no choice without Kawa: the default brand", [sunset], null, null],
    ["no choice, two brands: only the shipped one turns on", [sunset, kawa], null, "kawa"],
    ["the device chose another brand", [kawa, sunset], "sunset", "sunset"],
    ["the device chose the default brand", [kawa, sunset], DEFAULT_BRAND_CHOICE, null],
    ["Kawa turned off", [{ ...kawa, disabled: true }], null, null],
    [
      "the chosen brand turned off: default, not Kawa",
      [kawa, { ...sunset, disabled: true }],
      "sunset",
      null,
    ],
    ["the chosen plugin was deleted", [kawa], "sunset", null],
    ["safe mode", [{ ...kawa, safeMode: true }], null, null],
    [
      "safe mode with a choice",
      [
        { ...kawa, safeMode: true },
        { ...sunset, safeMode: true },
      ],
      "sunset",
      null,
    ],
    [
      "a draft's brand never applies",
      [{ ...kawa, draftThreadId: "thread-1" as never }],
      null,
      null,
    ],
    ["no plugins", [], null, null],
  ] satisfies ReadonlyArray<[string, ReadonlyArray<PluginInfo>, string | null, string | null]>)(
    "%s",
    (_, plugins, choice, expected) => {
      expect(resolveActiveBrand({ plugins, choice })?.pluginId ?? null).toBe(expected);
    },
  );
});

describe("brand vocabulary", () => {
  const brand = {
    ...kawa.brand!,
    vocabulary: {
      agent: { one: "Koi", other: "Koi", zero: "No koi" },
      project: { one: "Tributary", other: "Tributaries" },
      "status.running": "Swimming",
      locales: {
        de: { project: { one: "Zufluss", other: "Zufl?sse" } },
        "de-AT": { "status.running": "Schwimmt", project: { one: "Bach" } },
      },
    },
  };

  it("resolves singular, plural and zero forms without deriving irregular nouns", () => {
    expect(resolveBrandNoun(brand, "agent", "en", "agents", 1)).toBe("Koi");
    expect(resolveBrandNoun(brand, "agent", "en", "agents", 4)).toBe("Koi");
    expect(resolveBrandNoun(brand, "agent", "en", "agents", 0)).toBe("No koi");
    expect(resolveBrandNoun(brand, "project", "en", "projects", 1)).toBe("Tributary");
    expect(resolveBrandNoun(brand, "project", "en", "projects", 2)).toBe("Tributaries");
  });

  it("uses locale terms, brand defaults, and translated built-in fallback in order", () => {
    expect(resolveBrandNoun(brand, "project", "de-DE", "Projekte", 2)).toBe("Zufl?sse");
    expect(resolveBrandText(brand, "status.running", "de-AT", "L?uft")).toBe("Schwimmt");
    expect(resolveBrandNoun(brand, "project", "de-AT", "Projekte", 1)).toBe("Bach");
    expect(resolveBrandNoun(brand, "project", "de-AT", "Projekte", 2)).toBe("Zufl?sse");
    expect(resolveBrandText(brand, "status.running", "fr", "En cours")).toBe("Swimming");
    expect(resolveBrandNoun(brand, "worktree", "de", "Worktrees", 2)).toBe("Worktrees");
    expect(resolveBrandNoun(undefined, "project", "de", "Projekte", 2)).toBe("Projekte");
  });
});
