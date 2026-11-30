interface PluginApi {
  readonly mcp: {
    readonly tools: (server: string) => Promise<ReadonlyArray<{ readonly name: string }>>;
    readonly call: (server: string, tool: string, args: unknown) => Promise<unknown>;
  };
}

export default function mcpDemo(api: PluginApi) {
  return {
    tools: async () => (await api.mcp.tools("echo")).map((tool) => tool.name),
    echo: (input?: { readonly text?: string }) =>
      api.mcp.call("echo", "echo", { text: input?.text ?? "hi" }),
  };
}
