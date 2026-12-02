// The engine runs this as `workflow-demo/review` while the plugin is on.
T3.workflow(
  "review",
  { version: 1, payload: Schema.Struct({ topic: Schema.String }), returns: Schema.String },
  (payload) =>
    Effect.map(T3.wait("approve", { returns: Schema.String }), (said) =>
      Option.getOrElse(said, () => `${payload.topic}: nobody approved`),
    ),
);
