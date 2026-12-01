/**
 * Tonicode airgap mode: no outbound internet calls. A `T3CODE_AIRGAP=1` build bakes it into every
 * bundle (scripts/lib/airgap.ts); a server or desktop app also turns it on with `T3CODE_AIRGAP=1`.
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

declare const __T3CODE_BUILD_AIRGAP__: boolean | undefined;

/** Baked at build time. The only signal a browser bundle has. */
export const isAirgapBuild: boolean =
  typeof __T3CODE_BUILD_AIRGAP__ !== "undefined" && __T3CODE_BUILD_AIRGAP__;

const TRUE_VALUES = ["1", "true", "yes", "on"];

export const isAirgapEnv = (env: Readonly<Record<string, string | undefined>>): boolean =>
  isAirgapBuild || TRUE_VALUES.includes(env.T3CODE_AIRGAP?.trim().toLowerCase() ?? "");

/** Airgap mode for server and desktop code that reads its environment through Effect `Config`. */
export const AirgapConfig: Effect.Effect<boolean> = Effect.gen(function* () {
  return isAirgapEnv({
    T3CODE_AIRGAP: yield* Config.String("T3CODE_AIRGAP").pipe(Config.withDefault("")),
  });
}).pipe(Effect.orElseSucceed(() => false));
