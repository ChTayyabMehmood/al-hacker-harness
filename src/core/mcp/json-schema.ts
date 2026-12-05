import { sanitizeTerminalText } from "../../shared/sanitize.ts";

export function sanitizeMcpText(input: string, maxLen = 1000): string {
  return sanitizeTerminalText(input).slice(0, maxLen);
}

export interface JsonSchemaValidationResult {
  ok: boolean;
  errors: string[];
}

function getJsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" : "number";
  }
  return typeof value;
}

function matchesExpectedType(expected: string, actual: string, value: unknown): boolean {
  if (expected === actual) return true;
  if (expected === "number" && actual === "integer") return true;
  if (expected === "integer" && typeof value === "number" && Number.isInteger(value)) return true;
  return false;
}

export function validateJsonSchema(
  schema: Record<string, unknown>,
  value: unknown,
  path = "$",
): JsonSchemaValidationResult {
  const errors: string[] = [];

  if ("const" in schema && value !== schema.const) {
    errors.push(`${path}: expected constant ${JSON.stringify(schema.const)}`);
    return { ok: false, errors };
  }

  if (Array.isArray(schema.enum)) {
    const matched = schema.enum.some((item) => JSON.stringify(item) === JSON.stringify(value));
    if (!matched) {
      errors.push(`${path}: value must be one of ${JSON.stringify(schema.enum)}`);
    }
  }

  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    const validAny = schema.anyOf.some(
      (sub) =>
        typeof sub === "object" &&
        sub !== null &&
        validateJsonSchema(sub as Record<string, unknown>, value, path).ok,
    );
    if (!validAny) {
      errors.push(`${path}: value does not satisfy anyOf schema branch`);
      return { ok: false, errors };
    }
  }

  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    const count = schema.oneOf.filter(
      (sub) =>
        typeof sub === "object" &&
        sub !== null &&
        validateJsonSchema(sub as Record<string, unknown>, value, path).ok,
    ).length;
    if (count !== 1) {
      errors.push(`${path}: value must satisfy exactly one oneOf schema branch (matched ${count})`);
      return { ok: false, errors };
    }
  }

  const schemaType = schema.type;
  const actualType = getJsonType(value);
  if (typeof schemaType === "string") {
    if (!matchesExpectedType(schemaType, actualType, value)) {
      errors.push(`${path}: expected ${schemaType}, got ${actualType}`);
      return { ok: false, errors };
    }
  } else if (Array.isArray(schemaType)) {
    const validType = schemaType.some(
      (t) => typeof t === "string" && matchesExpectedType(t, actualType, value),
    );
    if (!validType) {
      errors.push(`${path}: expected one of [${schemaType.join(", ")}], got ${actualType}`);
      return { ok: false, errors };
    }
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      errors.push(`${path}: string length < minLength ${schema.minLength}`);
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      errors.push(`${path}: string length > maxLength ${schema.maxLength}`);
    }
    if (typeof schema.pattern === "string" && schema.pattern.length <= 200) {
      try {
        const re = new RegExp(schema.pattern);
        if (!re.test(value)) {
          errors.push(`${path}: string does not match pattern ${schema.pattern}`);
        }
      } catch {
        // Ignore invalid upstream regex patterns safely
      }
    }
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      errors.push(`${path}: number < minimum ${schema.minimum}`);
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      errors.push(`${path}: number > maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      errors.push(`${path}: array length < minItems ${schema.minItems}`);
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      errors.push(`${path}: array length > maxItems ${schema.maxItems}`);
    }
    if (typeof schema.items === "object" && schema.items !== null && !Array.isArray(schema.items)) {
      const itemSchema = schema.items as Record<string, unknown>;
      for (let i = 0; i < value.length; i += 1) {
        const itemRes = validateJsonSchema(itemSchema, value[i], `${path}[${i}]`);
        errors.push(...itemRes.errors);
      }
    }
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const props =
      typeof schema.properties === "object" && schema.properties !== null
        ? (schema.properties as Record<string, Record<string, unknown>>)
        : undefined;

    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (typeof reqKey === "string" && !(reqKey in obj)) {
          errors.push(`${path}.${reqKey}: missing required property`);
        }
      }
    }

    for (const [k, propVal] of Object.entries(obj)) {
      if (props && k in props && typeof props[k] === "object" && props[k] !== null) {
        const propRes = validateJsonSchema(props[k], propVal, `${path}.${k}`);
        errors.push(...propRes.errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}.${k}: unknown property disallowed by additionalProperties=false`);
      } else if (
        typeof schema.additionalProperties === "object" &&
        schema.additionalProperties !== null
      ) {
        const extraRes = validateJsonSchema(
          schema.additionalProperties as Record<string, unknown>,
          propVal,
          `${path}.${k}`,
        );
        errors.push(...extraRes.errors);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
