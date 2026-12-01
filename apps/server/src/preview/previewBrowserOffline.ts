/**
 * Tonicode airgap: install chrome-headless-shell from a zip on disk instead of downloading it.
 * Looks for `chrome-headless-shell-<platform>.zip` in `$T3CODE_CHROME_HEADLESS_SHELL_DIR`, then in
 * `<t3 home>/tools`. In airgap mode the network is never used, so a missing zip fails with the path
 * to copy it to. The offline package (scripts/airgap-package.ts) carries the zips.
 */
import { AirgapConfig } from "@t3tools/shared/airgap";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const CHROME_HEADLESS_SHELL_DIR_ENV = "T3CODE_CHROME_HEADLESS_SHELL_DIR";

export const chromeHeadlessShellZipName = (chromePlatform: string) =>
  `chrome-headless-shell-${chromePlatform}.zip`;

/** The local zip to install from, or undefined to download it. */
export const resolveOfflineBrowserArchive = Effect.fn("PreviewBrowser.resolveOfflineArchive")(
  function* (baseDir: string, chromePlatform: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const name = chromeHeadlessShellZipName(chromePlatform);
    const bundledDir = yield* Config.String(CHROME_HEADLESS_SHELL_DIR_ENV).pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    );
    const homeZip = path.join(baseDir, "tools", name);
    for (const candidate of [
      ...(bundledDir.trim() ? [path.join(bundledDir.trim(), name)] : []),
      homeZip,
    ]) {
      if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) return candidate;
    }
    return (yield* AirgapConfig) ? homeZip : undefined;
  },
);
