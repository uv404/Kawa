interface PluginApi {
  readonly pluginId: string;
}

export default function hello(api: PluginApi) {
  return {
    "say-hello": () => `Hello from ${api.pluginId}!`,
    greet: (input?: { readonly name?: string }) => ({
      message: `Hello, ${input?.name ?? "world"}, from ${api.pluginId}'s server code.`,
    }),
  };
}
