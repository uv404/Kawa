interface PluginApi {
  readonly pluginId: string;
}

export default function hello(api: PluginApi) {
  return {
    greet: (input?: { readonly name?: string }) => ({
      message: `Hello, ${input?.name ?? "world"}, from ${api.pluginId}'s server code.`,
    }),
  };
}
