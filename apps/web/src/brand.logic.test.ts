import type { PluginInfo } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_BRAND_CHOICE, resolveActiveBrand } from "./brand.logic";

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
