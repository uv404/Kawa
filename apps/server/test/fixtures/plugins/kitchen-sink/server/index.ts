export default (api: { publish: (channel: string, value: unknown) => Promise<void> }) => ({
  status: async () => {
    await api.publish("status", { connected: true });
    return { connected: true };
  },
});
