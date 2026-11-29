interface PluginApi {
  readonly pluginId: string;
  readonly publish: (channel: string, value: unknown) => void;
}

export default function liveDemo(api: PluginApi) {
  let count = 0;
  api.publish("count", count);
  // Publishing with no view open sends nothing over the wire; the host only keeps the last value.
  setInterval(() => api.publish("count", ++count), 1_000);
  return {
    now: () => new Date().toISOString(),
    /** Publishes many values at once; viewers get the last one, batched. */
    burst: (input?: { readonly times?: number }) => {
      for (let i = 0; i < (input?.times ?? 100); i++) api.publish("count", ++count);
      return count;
    },
  };
}
