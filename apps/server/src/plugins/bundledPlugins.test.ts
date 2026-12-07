import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { seedBundledPlugin } from "./bundledPlugins.ts";

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeLegacyManifest = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.String,
      brand: Schema.Struct({ vocabulary: Schema.Record(Schema.String, Schema.Unknown) }),
    }),
  ),
);

describe("bundled plugin upgrades", () => {
  it.effect("updates shipped files while preserving edits, deletions and a removed plugin", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const source = path.join(root, "bundled");
      const target = path.join(root, "kawa");
      const marker = path.join(root, ".seeded-kawa");
      yield* fs.makeDirectory(source);
      yield* fs.writeFileString(path.join(source, "plugin.json"), "version one");
      yield* fs.writeFileString(path.join(source, "theme.json"), "original theme");
      yield* fs.writeFileString(path.join(source, "deleted.txt"), "removed by user");
      const seed = seedBundledPlugin({ source, target, marker });
      yield* seed;
      yield* fs.writeFileString(path.join(target, "theme.json"), "my theme");
      yield* fs.remove(path.join(target, "deleted.txt"));

      yield* fs.writeFileString(path.join(source, "plugin.json"), "version two");
      yield* fs.writeFileString(path.join(source, "theme.json"), "new shipped theme");
      yield* fs.writeFileString(path.join(source, "new.txt"), "new asset");
      yield* seed;
      expect(yield* fs.readFileString(path.join(target, "plugin.json"))).toBe("version two");
      expect(yield* fs.readFileString(path.join(target, "theme.json"))).toBe("my theme");
      expect(yield* fs.exists(path.join(target, "deleted.txt"))).toBe(false);
      expect(yield* fs.readFileString(path.join(target, "new.txt"))).toBe("new asset");
      yield* seed;
      expect(yield* fs.readFileString(path.join(target, "theme.json"))).toBe("my theme");

      yield* fs.writeFileString(path.join(target, "plugin.json"), "my manifest");
      yield* fs.writeFileString(path.join(source, "plugin.json"), "version three");
      yield* seed;
      expect(yield* fs.readFileString(path.join(target, "plugin.json"))).toBe("my manifest");

      yield* fs.remove(target, { recursive: true });
      yield* seed;
      expect(yield* fs.exists(target)).toBe(false);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
  it.effect("migrates a legacy font-bearing Kawa install without replacing a local theme", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const source = path.join(import.meta.dirname, "../../bundled-plugins/kawa");
      const target = path.join(root, "kawa");
      const marker = path.join(root, ".seeded-kawa");
      yield* fs.copy(source, target);
      const manifestPath = path.join(target, "plugin.json");
      const contents = yield* fs.readFileString(manifestPath);
      const current = decodeLegacyManifest(contents);
      const legacy = decodeJson(contents) as {
        version: string;
        brand: { vocabulary: Record<string, unknown> };
      };
      legacy.version = "1.4.0";
      legacy.brand.vocabulary = Object.fromEntries(
        ["agent", "project", "thread"].map((key) => [key, current.brand.vocabulary[key]]),
      );
      yield* fs.writeFileString(manifestPath, encodeJson(legacy));
      yield* fs.writeFileString(marker, "");
      const themePath = path.join(target, "brand/theme.json");
      const theme = (yield* fs.readFileString(themePath)) + "\n";
      yield* fs.writeFileString(themePath, theme);
      yield* seedBundledPlugin({ source, target, marker });
      expect(yield* fs.readFileString(manifestPath)).toContain('"version": "1.5.0"');
      expect(yield* fs.readFileString(themePath)).toBe(theme);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
