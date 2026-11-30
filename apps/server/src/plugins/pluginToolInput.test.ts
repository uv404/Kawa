import { describe, expect, it } from "vite-plus/test";

import { toolInputError } from "./pluginToolInput.ts";

const schema = {
  type: "object",
  properties: {
    title: { type: "string" },
    points: { type: "number" },
    tags: { type: "array", items: { type: "string" } },
    column: { enum: ["todo", "done"] },
  },
  required: ["title"],
  additionalProperties: false,
};

describe("toolInputError", () => {
  it("accepts input that fits, and any input without a schema", () => {
    expect(toolInputError(schema, { title: "a", points: 2.5, tags: ["x"], column: "done" })).toBe(
      undefined,
    );
    expect(toolInputError(undefined, { anything: 1 })).toBe(undefined);
  });

  it("names the path of the first problem", () => {
    expect(toolInputError(schema, {})).toBe("input.title: required");
    expect(toolInputError(schema, { title: 1 })).toBe("input.title: expected string, got integer");
    expect(toolInputError(schema, { title: "a", tags: ["x", 2] })).toBe(
      "input.tags[1]: expected string, got integer",
    );
    expect(toolInputError(schema, { title: "a", column: "doing" })).toBe(
      'input.column: expected one of "todo", "done"',
    );
    expect(toolInputError(schema, { title: "a", extra: true })).toBe("input.extra: not allowed");
    expect(toolInputError(schema, [])).toBe("input: expected object, got array");
  });
});
