import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as DesktopManagedPolicy from "../app/DesktopManagedPolicy.ts";
import * as DesktopUpdatePolicy from "./DesktopUpdatePolicy.ts";

const readPolicy = (env: Record<string, string>) =>
  Effect.service(DesktopUpdatePolicy.DesktopUpdatePolicy).pipe(
    Effect.provide(
      DesktopUpdatePolicy.layer.pipe(
        Layer.provide(DesktopManagedPolicy.layerTest()),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
      ),
    ),
  );

describe("DesktopUpdatePolicy", () => {
  it.effect("turns updates off in airgap mode", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* readPolicy({ T3CODE_AIRGAP: "1" }),
        DesktopUpdatePolicy.airgapUpdatePolicy,
      );
      assert.deepStrictEqual(yield* readPolicy({}), DesktopUpdatePolicy.unmanagedUpdatePolicy);
    }),
  );
});
