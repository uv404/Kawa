interface ConnectorResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly text: () => string;
}

interface PluginApi {
  readonly connectors: {
    readonly fetch: (connectorId: string, path: string) => Promise<ConnectorResponse>;
  };
}

export default function apiDemo(api: PluginApi) {
  return {
    status: async () => {
      // Tonicode adds the credential; this code never sees it.
      const response = await api.connectors.fetch("demo-api", "status");
      return { status: response.status, body: response.text().slice(0, 500) };
    },
  };
}
