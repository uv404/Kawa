interface ThreadSummary {
  readonly archived: boolean;
  readonly status: string;
}

interface PluginApi {
  readonly tonicode: {
    threads(input?: { readonly projectId?: string }): Promise<ReadonlyArray<ThreadSummary>>;
  };
}

export default function kawa(api: PluginApi) {
  return {
    // Koi are agents with a run going; a failed run leaves one caught in the reeds.
    pond: async () => {
      const threads = (await api.tonicode.threads()).filter((thread) => !thread.archived);
      return {
        koi: threads.filter((thread) => thread.status === "running").length,
        caught: threads.filter((thread) => thread.status === "failed").length,
      };
    },
  };
}
