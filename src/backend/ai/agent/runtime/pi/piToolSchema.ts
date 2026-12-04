import type { Tool, TranscriptContext } from '@earendil-works/pi-ai';

import type { SupportedPiApi } from './piApiAdapters';

type Schema = Record<string, unknown>;

const UNSUPPORTED_KEYWORDS = new Set([
  '$schema',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'uniqueItems',
]);
const STRICT_UNSUPPORTED_KEYWORDS = new Set([
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'minProperties',
  'maxProperties',
  'default',
]);
const GEMINI_UNSUPPORTED_KEYWORDS = new Set([
  '$id',
  '$ref',
  '$defs',
  'definitions',
  '$anchor',
  '$dynamicRef',
  '$dynamicAnchor',
  '$vocabulary',
  '$comment',
  'additionalProperties',
  'propertyNames',
  'patternProperties',
  'minProperties',
  'maxProperties',
  'dependencies',
  'dependentRequired',
  'dependentSchemas',
  'unevaluatedProperties',
  'additionalItems',
  'unevaluatedItems',
  'contains',
  'minContains',
  'maxContains',
  'allOf',
  'not',
  'if',
  'then',
  'else',
]);
const ANTHROPIC_UNSUPPORTED_ROOT_KEYWORDS = [
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
];
const SCHEMA_MAPS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependencies',
  'dependentSchemas',
]);
const SUBSCHEMAS = new Set([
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

/** Pi has already folded Context.tools into the leading system message. */
export function sanitizePiToolSchemas(
  context: TranscriptContext,
  api: SupportedPiApi,
  isGeminiChat = false,
): TranscriptContext {
  return {
    ...context,
    messages: context.messages.map((message) =>
      message.role === 'system' && message.toolsAdded
        ? {
            ...message,
            toolsAdded: message.toolsAdded.map((tool) => sanitizeTool(tool, api, isGeminiChat)),
          }
        : message,
    ),
  };
}

function sanitizeTool(tool: Tool, api: SupportedPiApi, isGeminiChat: boolean): Tool {
  const root = isSchema(tool.parameters) ? structuredClone(tool.parameters) : {};
  const isGemini = api === 'google-generative-ai' || api === 'google-vertex';
  const isStrict = !!tool.constrainedSampling && tool.constrainedSampling.type === 'json_schema';
  const { schema, visited } = resolveReference(root, root, new Set());
  const objectRoot = normalizeObjectRoot(schema, root, visited);
  const parameters = sanitizeSchema(objectRoot, visited) as Schema;
  if (api === 'anthropic-messages') {
    for (const key of ANTHROPIC_UNSUPPORTED_ROOT_KEYWORDS) delete parameters[key];
  }
  return { ...tool, parameters };

  function sanitizeSchema(value: unknown, seen: ReadonlySet<string>): unknown {
    if (Array.isArray(value)) return value.map((child) => sanitizeSchema(child, seen));
    if (!isSchema(value)) return value;

    const resolved = isGemini
      ? resolveReference(value, root, seen)
      : { schema: value, visited: seen };
    const result = Object.fromEntries(
      Object.entries(resolved.schema).flatMap(([key, child]) => {
        if (
          UNSUPPORTED_KEYWORDS.has(key) ||
          (isGemini && GEMINI_UNSUPPORTED_KEYWORDS.has(key)) ||
          (isGeminiChat && key === 'propertyNames') ||
          (isStrict && STRICT_UNSUPPORTED_KEYWORDS.has(key)) ||
          (key === 'pattern' && !isPortablePattern(child)) ||
          (key === 'required' && child === null)
        ) {
          return [];
        }
        if (SCHEMA_MAPS.has(key) && isSchema(child)) {
          const entries = Object.entries(child).map(([name, schema]) => [
            name,
            sanitizeSchema(schema, resolved.visited),
          ]);
          return [[key, Object.fromEntries(entries)]];
        }
        return [[key, SUBSCHEMAS.has(key) ? sanitizeSchema(child, resolved.visited) : child]];
      }),
    );
    return isGemini ? normalizeGeminiSchema(result) : result;
  }
}

function normalizeObjectRoot(schema: Schema, root: Schema, visited: ReadonlySet<string>): Schema {
  if (!allowsObject(schema.type)) {
    return {
      type: 'object',
      properties: {},
      ...(typeof schema.description === 'string' ? { description: schema.description } : {}),
    };
  }

  const properties = isSchema(schema.properties)
    ? schema.properties
    : collectComposedProperties(schema, root, visited);
  return { ...schema, type: 'object', properties };
}

function collectComposedProperties(
  schema: Schema,
  root: Schema,
  visited: ReadonlySet<string>,
): Schema {
  const properties = new Map<string, unknown>();
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    const branches = schema[key];
    if (!Array.isArray(branches)) continue;
    for (const branch of branches) {
      if (!isSchema(branch)) continue;
      const resolved = resolveReference(branch, root, visited);
      if (!allowsObject(resolved.schema.type)) continue;
      const fields = isSchema(resolved.schema.properties)
        ? resolved.schema.properties
        : collectComposedProperties(resolved.schema, root, resolved.visited);
      for (const [name, field] of Object.entries(fields)) {
        const previous = properties.get(name);
        properties.set(
          name,
          properties.has(name) && previous !== field ? { anyOf: [previous, field] } : field,
        );
      }
    }
  }
  return Object.fromEntries(properties);
}

function allowsObject(type: unknown): boolean {
  return (
    type === undefined || type === 'object' || (Array.isArray(type) && type.includes('object'))
  );
}

function resolveReference(
  schema: Schema,
  root: Schema,
  visited: ReadonlySet<string>,
): { schema: Schema; visited: ReadonlySet<string> } {
  if (typeof schema.$ref !== 'string') return { schema, visited };
  const { $ref: ref, ...siblings } = schema;
  if (visited.has(ref)) return { schema: siblings, visited };
  const target = resolveLocalPointer(root, ref);
  if (!isSchema(target)) return { schema: siblings, visited };

  const resolved = resolveReference(target, root, new Set([...visited, ref]));
  return { schema: { ...resolved.schema, ...siblings }, visited: resolved.visited };
}

function resolveLocalPointer(root: Schema, ref: string): unknown {
  if (!ref.startsWith('#/')) return undefined;
  let target: unknown = root;
  for (const segment of ref.slice(2).split('/')) {
    let key: string;
    try {
      key = decodeURIComponent(segment).replace(/~1/g, '/').replace(/~0/g, '~');
    } catch {
      return undefined;
    }
    if ((!isSchema(target) && !Array.isArray(target)) || !Object.hasOwn(target, key)) {
      return undefined;
    }
    target = (target as Schema)[key];
  }
  return target;
}

function normalizeGeminiSchema(schema: Schema): Schema {
  for (const key of ['anyOf', 'oneOf']) {
    const branches = schema[key];
    if (!Array.isArray(branches) || branches.length !== 2) continue;
    const nullIndex = branches.findIndex((branch) => isSchema(branch) && branch.type === 'null');
    if (nullIndex < 0) continue;
    const branch: unknown = branches[1 - nullIndex];
    if (isSchema(branch) && branch.type !== 'null') {
      delete schema[key];
      schema = { ...branch, ...schema, nullable: true };
    }
  }

  if (Array.isArray(schema.type)) {
    const nullable = schema.type.includes('null');
    const types = schema.type.filter((type) => type !== 'null');
    if (types.length === 1) schema.type = types[0];
    else if (types.length === 0) schema.type = 'null';
    else {
      schema.anyOf ??= types.map((type) => ({ type }));
      delete schema.type;
    }
    if (nullable && types.length > 0) schema.nullable = true;
  }

  if (Object.hasOwn(schema, 'const')) {
    schema.enum = [schema.const];
    delete schema.const;
  }

  if (schema.type === 'object' || isSchema(schema.properties)) {
    const properties = isSchema(schema.properties) ? schema.properties : {};
    schema.properties = properties;
    if (Array.isArray(schema.required)) {
      schema.required = schema.required.filter(
        (name) => typeof name === 'string' && Object.hasOwn(properties, name),
      );
    }
  } else {
    delete schema.required;
  }
  return schema;
}

function isPortablePattern(pattern: unknown): boolean {
  if (
    typeof pattern !== 'string' ||
    /(?<!\\)(?:\\\\)*\\u/u.test(pattern) ||
    /[\uD800-\uDFFF]/u.test(pattern)
  ) {
    return false;
  }
  try {
    const compiled = new RegExp(pattern);
    return Boolean(compiled);
  } catch {
    return false;
  }
}

function isSchema(value: unknown): value is Schema {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
