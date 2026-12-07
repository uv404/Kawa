// @effect-diagnostics nodeBuiltinImport:off - SHA-256 fingerprints preserve locally edited bundled plugin files.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { PLUGIN_MANIFEST_FILE_NAME } from "@t3tools/contracts";

const SeedRecord = Schema.Struct({
  files: Schema.Record(Schema.String, Schema.String),
});
const encodeSeedRecord = Schema.encodeSync(Schema.fromJsonString(SeedRecord));
const decodeSeedRecord = Schema.decodeOption(Schema.fromJsonString(SeedRecord));
const hash = (bytes: Uint8Array | string) =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");

// Empty markers from earlier builds cannot prove ownership of arbitrary local plugins.
const LEGACY_KAWA_MANIFEST_HASHES = new Set([
  "7a408b312e80247ddb36fd0f08708cb67df7d24973e234dc4a81127c5c829752",
  "c4dc2d3b05322ed61db42df68df636efa444ccf8196e6c7f948a36bf70b8848f",
]);

function manifestFingerprint(text: string) {
  try {
    const normalized = JSON.stringify(JSON.parse(text), (_key, value: unknown) =>
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
          )
        : value,
    );
    return hash(normalized);
  } catch {
    return null;
  }
}

export const seedBundledPlugin = Effect.fn("seedBundledPlugin")(function* (input: {
  readonly source: string;
  readonly target: string;
  readonly marker: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const markerExists = yield* fs.exists(input.marker);
  const targetExists = yield* fs.exists(input.target);
  if (markerExists && !targetExists) return;
  const parent = path.dirname(input.target);
  if (targetExists) {
    const root = yield* fs.realPath(parent);
    const target = yield* fs.realPath(input.target);
    if (path.relative(root, target) !== path.basename(input.target)) return;
  }

  const entries = yield* fs.readDirectory(input.source, { recursive: true });
  const contents = yield* Effect.forEach(entries.sort(), (file) =>
    Effect.gen(function* () {
      const sourcePath = path.join(input.source, file);
      if ((yield* fs.lstat(sourcePath)).type !== "File") return null;
      return { file, bytes: yield* fs.readFile(sourcePath) };
    }),
  );
  const files = contents.filter((file) => file !== null);
  const nextHashes = Object.fromEntries(files.map(({ file, bytes }) => [file, hash(bytes)]));

  if (!targetExists) {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const stage = yield* fs.makeTempDirectoryScoped({ directory: parent, prefix: ".seed-" });
        const stagedPlugin = path.join(stage, "plugin");
        yield* fs.copy(input.source, stagedPlugin);
        yield* fs.rename(stagedPlugin, input.target);
      }),
    );
    yield* fs.writeFileString(input.marker, encodeSeedRecord({ files: nextHashes }));
    return;
  }

  const marker = yield* fs.readFileString(input.marker).pipe(Effect.orElseSucceed(() => ""));
  const record = decodeSeedRecord(marker);
  const previousHashes: Record<string, string> =
    record._tag === "Some" ? { ...record.value.files } : {};
  const manifestPath = path.join(input.target, PLUGIN_MANIFEST_FILE_NAME);
  const manifest = yield* fs.readFileString(manifestPath).pipe(Effect.option);
  if (manifest._tag === "None") return;
  if (record._tag === "None") {
    if (
      hash(manifest.value) !== nextHashes[PLUGIN_MANIFEST_FILE_NAME] &&
      (path.basename(input.target) !== "kawa" ||
        !LEGACY_KAWA_MANIFEST_HASHES.has(manifestFingerprint(manifest.value) ?? ""))
    )
      return;
    previousHashes[PLUGIN_MANIFEST_FILE_NAME] = hash(manifest.value);
  }

  const installedManifestHash = hash(manifest.value);
  if (
    installedManifestHash !== previousHashes[PLUGIN_MANIFEST_FILE_NAME] &&
    installedManifestHash !== nextHashes[PLUGIN_MANIFEST_FILE_NAME]
  )
    return;

  yield* Effect.scoped(
    Effect.gen(function* () {
      const stage = yield* fs.makeTempDirectoryScoped({ directory: parent, prefix: ".seed-" });
      // Assets are installed before the manifest that references them, so a retry remains usable.
      const ordered = files.toSorted(
        (left, right) =>
          Number(left.file === PLUGIN_MANIFEST_FILE_NAME) -
          Number(right.file === PLUGIN_MANIFEST_FILE_NAME),
      );
      for (const { file, bytes } of ordered) {
        const destination = path.join(input.target, file);
        const exists = yield* fs.exists(destination);
        if (exists) {
          const info = yield* fs.lstat(destination);
          if (info.type !== "File") continue;
          const resolved = yield* fs.realPath(destination);
          const expected = path.resolve(input.target, file);
          if (path.relative(expected, resolved) !== "") continue;
          const current = hash(yield* fs.readFile(destination));
          if (current === nextHashes[file]) continue;
          if (current !== previousHashes[file]) continue;
        } else if (previousHashes[file] !== undefined) {
          continue;
        }
        let ancestor = path.dirname(destination);
        while (!(yield* fs.exists(ancestor))) ancestor = path.dirname(ancestor);
        const relative = path.relative(input.target, yield* fs.realPath(ancestor));
        if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
          continue;
        yield* fs.makeDirectory(path.dirname(destination), { recursive: true });
        const staged = path.join(stage, "file");
        yield* fs.writeFile(staged, bytes);
        if (exists) yield* fs.rename(staged, destination);
        else {
          yield* fs.link(staged, destination);
          yield* fs.remove(staged);
        }
      }
      const stagedMarker = path.join(stage, "marker");
      yield* fs.writeFileString(stagedMarker, encodeSeedRecord({ files: nextHashes }));
      yield* fs.rename(stagedMarker, input.marker);
    }),
  );
});
