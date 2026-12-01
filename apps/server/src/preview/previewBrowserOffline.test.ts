import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { resolveOfflineBrowserArchive } from "./previewBrowserOffline.ts";

const resolveWith = (env: Record<string, string>, baseDir: string) =>
  resolveOfflineBrowserArchive(baseDir, "win64").pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
  );

it.layer(NodeServices.layer)("resolveOfflineBrowserArchive", (it) => {
  it.effect("downloads outside airgap mode when no zip is on disk", () =>
    Effect.gen(function* () {
      const baseDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      expect(yield* resolveWith({}, baseDir)).toBeUndefined();
    }),
  );

  it.effect("in airgap mode, points at the tools folder even when the zip is missing", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const baseDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      expect(yield* resolveWith({ T3CODE_AIRGAP: "1" }, baseDir)).toBe(
        path.join(baseDir, "tools", "chrome-headless-shell-win64.zip"),
      );
    }),
  );

  it.effect("prefers the zip in the configured folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped();
      const bundled = path.join(baseDir, "bundled");
      yield* fs.makeDirectory(bundled);
      yield* fs.writeFileString(path.join(bundled, "chrome-headless-shell-win64.zip"), "zip");
      expect(yield* resolveWith({ T3CODE_CHROME_HEADLESS_SHELL_DIR: bundled }, baseDir)).toBe(
        path.join(bundled, "chrome-headless-shell-win64.zip"),
      );
    }),
  );
});
