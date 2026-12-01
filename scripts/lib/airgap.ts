// Tonicode airgap builds: `T3CODE_AIRGAP=1` at build time. See docs/user/airgap.md.

type Environment = Record<string, string | undefined>;

const TRUE_VALUES = ["1", "true", "yes", "on"];

// Everything that points a build at Clerk, the T3 Connect relay, or hosted trace collectors.
const CLOUD_PUBLIC_CONFIG_NAMES = [
  "T3CODE_CLERK_PUBLISHABLE_KEY",
  "VITE_CLERK_PUBLISHABLE_KEY",
  "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "T3CODE_CLERK_JWT_TEMPLATE",
  "VITE_CLERK_JWT_TEMPLATE",
  "EXPO_PUBLIC_CLERK_JWT_TEMPLATE",
  "T3CODE_CLERK_CLI_OAUTH_CLIENT_ID",
  "VITE_CLERK_CLI_OAUTH_CLIENT_ID",
  "T3CODE_CLERK_PASSKEY_RP_DOMAINS",
  "T3CODE_RELAY_URL",
  "VITE_T3CODE_RELAY_URL",
  "T3CODE_MOBILE_OTLP_TRACES_URL",
  "T3CODE_MOBILE_OTLP_TRACES_DATASET",
  "T3CODE_MOBILE_OTLP_TRACES_TOKEN",
  "EXPO_PUBLIC_OTLP_TRACES_URL",
  "EXPO_PUBLIC_OTLP_TRACES_DATASET",
  "EXPO_PUBLIC_OTLP_TRACES_TOKEN",
  "T3CODE_RELAY_CLIENT_OTLP_TRACES_URL",
  "T3CODE_RELAY_CLIENT_OTLP_TRACES_DATASET",
  "T3CODE_RELAY_CLIENT_OTLP_TRACES_TOKEN",
  "VITE_RELAY_OTLP_TRACES_URL",
  "VITE_RELAY_OTLP_TRACES_DATASET",
  "VITE_RELAY_OTLP_TRACES_TOKEN",
];

export const isAirgapBuildEnv = (env: Environment) =>
  TRUE_VALUES.includes(env.T3CODE_AIRGAP?.trim().toLowerCase() ?? "");

/** An airgap build ships no cloud endpoints, so nothing in it can reach Clerk, the relay or trace collectors. */
export function applyAirgapBuildEnv(env: Environment): Environment {
  if (!isAirgapBuildEnv(env)) return env;
  const stripped: Environment = { ...env, T3CODE_AIRGAP: "1" };
  for (const name of CLOUD_PUBLIC_CONFIG_NAMES) delete stripped[name];
  return stripped;
}

/** Bundler `define` that bakes airgap mode into a bundle; `@t3tools/shared/airgap` reads it. */
export const airgapBuildDefine = (env: Environment) => ({
  __T3CODE_BUILD_AIRGAP__: JSON.stringify(isAirgapBuildEnv(env)),
});
