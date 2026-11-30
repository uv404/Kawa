// shortcut: checks the JSON Schema keywords short tool inputs use (type, properties, required,
// items, enum, additionalProperties: false); add a full validator if plugins need more.
type JsonSchema = {
  readonly type?: string | ReadonlyArray<string>;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: ReadonlyArray<string>;
  readonly items?: JsonSchema;
  readonly enum?: ReadonlyArray<unknown>;
  readonly additionalProperties?: boolean | JsonSchema;
};

const typeOf = (value: unknown): string => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
};

const matchesType = (value: unknown, type: string) =>
  type === typeOf(value) || (type === "number" && typeOf(value) === "integer");

/** Why `value` does not fit `schema`, naming the path, or `undefined` when it fits. */
export function toolInputError(schema: unknown, value: unknown, at = "input"): string | undefined {
  if (typeof schema !== "object" || schema === null) return undefined;
  const rule = schema as JsonSchema;
  if (rule.type !== undefined) {
    const types = typeof rule.type === "string" ? [rule.type] : rule.type;
    if (!types.some((type) => matchesType(value, type))) {
      return `${at}: expected ${types.join(" or ")}, got ${typeOf(value)}`;
    }
  }
  if (rule.enum && !rule.enum.some((option) => option === value)) {
    return `${at}: expected one of ${rule.enum.map((option) => JSON.stringify(option)).join(", ")}`;
  }
  if (Array.isArray(value) && rule.items) {
    for (const [index, item] of value.entries()) {
      const error = toolInputError(rule.items, item, `${at}[${index}]`);
      if (error) return error;
    }
  }
  if (typeOf(value) === "object") {
    const object = value as Record<string, unknown>;
    for (const key of rule.required ?? []) {
      if (!Object.hasOwn(object, key)) return `${at}.${key}: required`;
    }
    for (const [key, child] of Object.entries(object)) {
      const property = rule.properties?.[key];
      if (property) {
        const error = toolInputError(property, child, `${at}.${key}`);
        if (error) return error;
      } else if (rule.additionalProperties === false) {
        return `${at}.${key}: not allowed`;
      }
    }
  }
  return undefined;
}
