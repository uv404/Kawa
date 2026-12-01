import { describe, expect, it } from "vite-plus/test";

import { airgapBuildDefine } from "./airgap.ts";
import { loadRepoEnv } from "./public-config.ts";

const cloudEnv = {
  T3CODE_CLERK_PUBLISHABLE_KEY: "pk_ci",
  T3CODE_CLERK_JWT_TEMPLATE: "template_ci",
  T3CODE_RELAY_URL: "https://relay.example.test",
  T3CODE_RELAY_CLIENT_OTLP_TRACES_URL: "https://traces.example.test",
};

describe("airgap builds", () => {
  it("strip every cloud endpoint and bake airgap mode", () => {
    const env = loadRepoEnv({ baseEnv: { ...cloudEnv, T3CODE_AIRGAP: "true" }, repoRoot: "/nope" });
    expect(env.T3CODE_AIRGAP).toBe("1");
    expect(Object.keys(env).filter((name) => /CLERK|RELAY|OTLP_TRACES/.test(name))).toStrictEqual(
      [],
    );
    expect(airgapBuildDefine(env)).toStrictEqual({ __T3CODE_BUILD_AIRGAP__: "true" });
  });

  it("leave normal builds alone", () => {
    const env = loadRepoEnv({ baseEnv: cloudEnv, repoRoot: "/nope" });
    expect(env.VITE_T3CODE_RELAY_URL).toBe("https://relay.example.test");
    expect(airgapBuildDefine(env)).toStrictEqual({ __T3CODE_BUILD_AIRGAP__: "false" });
  });
});
