import { AsyncResult, Atom } from "effect/reactivity";

import { pluginEnvironment } from "~/state/plugins";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { getPluginPages } from "./pluginPages";

export const primaryPluginPagesAtom = Atom.make((get) => {
  // Plugin bundles are served from the primary environment's HTTP origin.
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const result = get(pluginEnvironment.list({ environmentId, input: {} }));
  const plugins = AsyncResult.getOrElse(result, () => null);
  return {
    environmentId,
    pages: plugins ? getPluginPages(plugins) : AsyncResult.isFailure(result) ? [] : null,
  };
});
