import * as z from 'zod';

import type { RuntimeJsonValue } from '../runtime';

// Cache only the provider copy. Access, approvals and execution closures belong to each turn.
const portableSchemas = {
  input: new WeakMap<z.ZodType, RuntimeJsonValue>(),
  output: new WeakMap<z.ZodType, RuntimeJsonValue>(),
};

/**
 * `RuntimeTool.inputSchema` is portable JSON Schema handed straight to the
 * model provider, so the zod dialect marker is noise the provider may reject.
 * Every tool re-parses its input with the zod schema, so the model-facing copy
 * also drops what only repeats a type: the regex zod emits beside a `format`
 * and the safe-integer bounds of `.int()`, which cost hundreds of tokens per request.
 */
export function toRuntimeInputSchema(
  schema: z.ZodType,
  io: 'input' | 'output' = 'output',
): RuntimeJsonValue {
  const cached = portableSchemas[io].get(schema);
  if (cached !== undefined) return cached;
  const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(schema, { io }) as Record<
    string,
    unknown
  >;
  const compacted = compact(jsonSchema) as RuntimeJsonValue;
  assertPortableToolSchema(compacted);
  portableSchemas[io].set(schema, compacted);
  return compacted;
}

/** Model-facing validation feedback is bounded and never repeats the received payload. */
export function toolValidationError(error: z.ZodError): string {
  const details = error.issues
    .slice(0, 5)
    .map(
      (issue) =>
        `${issue.path.map(String).join('.').slice(0, 160) || 'root'}: ${issue.message.slice(0, 180)}`,
    );
  if (error.issues.length > 5) details.push(`${error.issues.length - 5} more errors omitted.`);
  return `Invalid input (${error.issues.length} errors):\n${details.join('\n')}`.slice(0, 2000);
}

function compact(value: unknown): unknown {
  if (Array.isArray(value)) return Object.freeze(value.map(compact));
  if (!value || typeof value !== 'object') return value;
  const node = value as Record<string, unknown>;
  return Object.freeze(
    Object.fromEntries(
      Object.entries(node).flatMap(([key, child]) =>
        (key === 'pattern' && typeof node.format === 'string') ||
        (key === 'minimum' && child === Number.MIN_SAFE_INTEGER) ||
        (key === 'maximum' && child === Number.MAX_SAFE_INTEGER)
          ? []
          : [[key, compact(child)]],
      ),
    ),
  );
}

const SCHEMA_MAP_KEYS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependencies',
  'dependentSchemas',
]);
const SUBSCHEMA_KEYS = new Set([
  'items',
  'prefixItems',
  'additionalItems',
  'unevaluatedItems',
  'contains',
  'additionalProperties',
  'unevaluatedProperties',
  'propertyNames',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
  'contentSchema',
]);

/**
 * Providers such as Moonshot reject tuple array schemas where `items` is `false` or an
 * array, or where Draft 2020-12 `prefixItems` is emitted. Fail at schema construction
 * time so non-portable `z.tuple(...)` definitions never reach model requests.
 */
export function assertPortableToolSchema(value: unknown, path = '$'): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertPortableToolSchema(entry, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  const node = value as Record<string, unknown>;
  if ('$schema' in node) {
    throw new Error(`Tool input schema at ${path} includes non-portable "$schema".`);
  }
  if ('prefixItems' in node) {
    throw new Error(`Tool input schema at ${path} uses non-portable "prefixItems".`);
  }
  if ('items' in node) {
    const items = node.items;
    if (!items || typeof items !== 'object' || Array.isArray(items)) {
      throw new Error(`Tool input schema at ${path}.items must be a JSON Schema object.`);
    }
  }
  for (const [key, child] of Object.entries(node)) {
    if (SCHEMA_MAP_KEYS.has(key) && child && typeof child === 'object' && !Array.isArray(child)) {
      for (const [propKey, propSchema] of Object.entries(child as Record<string, unknown>)) {
        assertPortableToolSchema(propSchema, `${path}.${key}.${propKey}`);
      }
    } else if (SUBSCHEMA_KEYS.has(key)) {
      assertPortableToolSchema(child, `${path}.${key}`);
    }
  }
}
