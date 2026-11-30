interface Row {
  readonly title: string;
  readonly url: string;
}

interface PluginApi {
  readonly tonicode: {
    readonly issues: (input?: object) => Promise<{ readonly entries: ReadonlyArray<Row> }>;
    readonly pullRequests: (input?: object) => Promise<{ readonly entries: ReadonlyArray<Row> }>;
  };
}

// Reads through Tonicode's own GitLab sign-in: no connector, no credential setup.
export default function gitlabActivity(api: PluginApi) {
  return {
    activity: async () => {
      const [mergeRequests, issues] = await Promise.all([
        api.tonicode.pullRequests({ state: "open", limit: 20 }),
        api.tonicode.issues({ state: "open", limit: 20 }),
      ]);
      const rows = (list: ReadonlyArray<Row>) => list.map(({ title, url }) => ({ title, url }));
      return { mergeRequests: rows(mergeRequests.entries), issues: rows(issues.entries) };
    },
  };
}
