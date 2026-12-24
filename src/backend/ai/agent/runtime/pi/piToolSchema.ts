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

const sanitizedParameters = new WeakMap<object, Map<string, Schema>>();

function sanitizeTool(tool: Tool, api: SupportedPiApi, isGeminiChat: boolean): Tool {
  const isAnthropic = api === 'anthropic-messages';
  const isGemini = api === 'google-generative-ai' || api === 'google-vertex';
  const isStrict = !!tool.constrainedSampling && tool.constrainedSampling.type === 'json_schema';
  const key = `${api}:${isGeminiChat}:${isStrict}`;
  const rawParameters = isSchema(tool.parameters) ? tool.parameters : undefined;
  const variants = rawParameters
    ? (sanitizedParameters.get(rawParameters) ?? new Map<string, Schema>())
    : undefined;
  const cached = variants?.get(key);
  if (cached) return { ...tool, parameters: cached };
  const root: Schema = rawParameters ? structuredClone(rawParameters) : {};
  const { schema, visited } = resolveReference(root, root, new Set());
  const objectRoot = normalizeObjectRoot(schema, root, visited, isAnthropic);
  const parameters = sanitizeSchema(objectRoot, visited) as Schema;
  if (isAnthropic) {
    for (const key of ANTHROPIC_UNSUPPORTED_ROOT_KEYWORDS) delete parameters[key];
  }
  if (rawParameters && variants) {
    variants.set(key, parameters);
    sanitizedParameters.set(rawParameters, variants);
  }
  return { ...tool, parameters };

  function sanitizeSchema(value: unknown, seen: ReadonlySet<string>): unknown {
    if (Array.isArray(value)) return value.map((child) => sanitizeSchema(child, seen));
    if (!isSchema(value)) return value;

    const resolved = isGemini
      ? resolveReference(value, root, seen)
      : { schema: value, visited: seen };
    const flattened =
      isGemini && Array.isArray(resolved.schema.allOf)
        ? flattenGeminiAllOf(resolved.schema, root, resolved.visited)
        : resolved;
    const result = Object.fromEntries(
      Object.entries(flattened.schema).flatMap(([key, child]) => {
        if (
          UNSUPPORTED_KEYWORDS.has(key) ||
          (isGemini &&
            GEMINI_UNSUPPORTED_KEYWORDS.has(key) &&
            !(key === 'additionalItems' && Array.isArray(flattened.schema.items))) ||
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
            sanitizeSchema(schema, flattened.visited),
          ]);
          return [[key, Object.fromEntries(entries)]];
        }
        return [[key, SUBSCHEMAS.has(key) ? sanitizeSchema(child, flattened.visited) : child]];
      }),
    );
    const normalized = normalizeTupleArraySchema(result);
    return isGemini ? normalizeGeminiSchema(normalized) : normalized;
  }
}

/**
 * Older persisted sessions and third-party schemas can carry Draft 2020-12 `prefixItems`,
 * Draft-07 tuple `items: [...]`, or boolean/non-object `items`. Providers such as Moonshot
 * reject non-object `items`, so collapse tuple schemas (preserving any open-tuple tail schema)
 * into a single object `items` schema.
 */
function normalizeTupleArraySchema(schema: Schema): Schema {
  if (!('prefixItems' in schema) && (!('items' in schema) || isSchema(schema.items))) {
    return schema;
  }
  const candidates: unknown[] = [];
  if (Array.isArray(schema.prefixItems)) candidates.push(...schema.prefixItems);
  if (Array.isArray(schema.items)) {
    candidates.push(...schema.items);
    if (isSchema(schema.additionalItems)) candidates.push(schema.additionalItems);
  } else if (isSchema(schema.items)) {
    candidates.push(schema.items);
  }
  const { prefixItems: _prefix, additionalItems: _additional, items: _items, ...rest } = schema;
  const unique = new Map<string, Schema>();
  for (const candidate of candidates) {
    if (!isSchema(candidate)) continue;
    const key = JSON.stringify(candidate);
    if (!unique.has(key)) unique.set(key, candidate);
  }
  const entries = [...unique.values()];
  const items: Schema =
    entries.length === 0 ? {} : entries.length === 1 ? entries[0] : { anyOf: entries };
  return { ...rest, items };
}

function normalizeObjectRoot(
  schema: Schema,
  root: Schema,
  visited: ReadonlySet<string>,
  mergeRootCombinators = false,
): Schema {
  if (!allowsObject(schema.type)) {
    return {
      type: 'object',
      properties: {},
      ...(typeof schema.description === 'string' ? { description: schema.description } : {}),
    };
  }

  const hasRootCombinator = ['allOf', 'anyOf', 'oneOf'].some((key) => Array.isArray(schema[key]));
  const properties = isSchema(schema.properties)
    ? mergeRootCombinators && hasRootCombinator
      ? { ...collectComposedProperties(schema, root, visited), ...schema.properties }
      : schema.properties
    : collectComposedProperties(schema, root, visited);
  return { ...schema, type: 'object', properties };
}

function flattenGeminiAllOf(
  schema: Schema,
  root: Schema,
  visited: ReadonlySet<string>,
): { schema: Schema; visited: ReadonlySet<string> } {
  const { allOf: branches, ...outer } = schema;
  if (!Array.isArray(branches)) return { schema, visited };

  const merged: Schema = {};
  const mergedProperties: Schema = {};
  const required = new Set<string>();
  let nextVisited = visited;
  let hasMergedProperties = false;

  const mergeEntry = (entry: Schema, branchVisited: ReadonlySet<string>) => {
    const flattened = Array.isArray(entry.allOf)
      ? flattenGeminiAllOf(entry, root, branchVisited)
      : { schema: entry, visited: branchVisited };
    nextVisited = new Set([...nextVisited, ...flattened.visited]);
    for (const [key, value] of Object.entries(flattened.schema)) {
      if (key === 'properties' && isSchema(value)) {
        Object.assign(mergedProperties, value);
        hasMergedProperties = true;
      } else if (key === 'required' && Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === 'string') required.add(item);
        }
      } else {
        merged[key] = value;
      }
    }
  };

  for (const branch of branches) {
    if (!isSchema(branch)) continue;
    const resolved = resolveReference(branch, root, visited);
    mergeEntry(resolved.schema, resolved.visited);
  }
  mergeEntry(outer, visited);

  if (hasMergedProperties) merged.properties = mergedProperties;
  if (required.size > 0) merged.required = [...required];
  return { schema: merged, visited: nextVisited };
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

  normalizeGeminiEnumAndConst(schema);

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

function matchesGeminiDeclaredType(value: unknown, declaredType: unknown): boolean {
  switch (declaredType) {
    case undefined:
      return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number';
    default:
      return false;
  }
}

function normalizeGeminiEnumAndConst(schema: Schema): void {
  const fromEnum = Array.isArray(schema.enum);
  if (!fromEnum && !Object.hasOwn(schema, 'const')) return;
  const rawValues = fromEnum ? (schema.enum as unknown[]) : [schema.const];
  const hasNull = rawValues.includes(null);
  const nonNull = rawValues.filter((value) => value !== null);
  const sameUntypedKind =
    schema.type !== undefined || nonNull.every((value) => typeof value === typeof nonNull[0]);
  if (
    nonNull.length > 0 &&
    sameUntypedKind &&
    nonNull.every((value) => matchesGeminiDeclaredType(value, schema.type))
  ) {
    schema.enum = nonNull;
    delete schema.const;
    if (hasNull) schema.nullable = true;
    return;
  }

  delete schema.enum;
  delete schema.const;
  const fallback = fromEnum
    ? `Original enum values (JSON): ${JSON.stringify(rawValues)}.`
    : `Required value (JSON): ${JSON.stringify(rawValues[0])}.`;
  schema.description =
    typeof schema.description === 'string' && schema.description.length > 0
      ? `${schema.description} ${fallback}`
      : fallback;
  if (schema.type === undefined && !schema.anyOf && !schema.oneOf) {
    schema.type =
      rawValues.length > 0 && rawValues.every((value) => isSchema(value)) ? 'object' : 'string';
  }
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
