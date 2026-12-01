import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { AirgapConfig, isAirgapEnv } from "./airgap.ts";

const readAirgap = (env: Record<string, string>) =>
  AirgapConfig.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    Effect.runSync,
  );

describe("airgap", () => {
  it("is on only for a truthy T3CODE_AIRGAP in an unbaked build", () => {
    expect(isAirgapEnv({ T3CODE_AIRGAP: "1" })).toBe(true);
    expect(isAirgapEnv({ T3CODE_AIRGAP: " TRUE " })).toBe(true);
    expect(isAirgapEnv({ T3CODE_AIRGAP: "0" })).toBe(false);
    expect(isAirgapEnv({})).toBe(false);
  });

  it("reads the same flag through Config", () => {
    expect(readAirgap({ T3CODE_AIRGAP: "yes" })).toBe(true);
    expect(readAirgap({})).toBe(false);
  });
});
