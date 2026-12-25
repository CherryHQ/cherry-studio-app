import * as z from 'zod';

import {
  assertPortableToolSchema,
  toRuntimeInputSchema,
  toolValidationError,
} from '../runtimeToolSchema';

describe('toRuntimeInputSchema', () => {
  test('reuses immutable provider schemas only for the same definition and direction', () => {
    const definition = z.object({ limit: z.int().default(10) });
    const input = toRuntimeInputSchema(definition, 'input');
    const output = toRuntimeInputSchema(definition);
    expect(toRuntimeInputSchema(definition, 'input')).toBe(input);
    expect(toRuntimeInputSchema(definition, 'output')).toBe(output);
    expect(input).not.toHaveProperty('required');
    expect(output).toHaveProperty('required', ['limit']);
    expect(Object.isFrozen(output)).toBe(true);
    expect(Object.isFrozen((output as { properties: object }).properties)).toBe(true);
    expect(toRuntimeInputSchema(definition.extend({ other: z.string() }))).toHaveProperty(
      'properties.other',
    );
  });

  test('drops what only repeats a type and keeps real constraints', () => {
    const schema = z.object({
      at: z.iso.datetime(),
      id: z.uuid(),
      code: z.string().regex(/^[A-Z]{3}$/),
      limit: z.number().int(),
      page: z.number().int().min(1).max(50),
      pattern: z.string(),
    });

    expect(toRuntimeInputSchema(schema)).toEqual({
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time' },
        id: { type: 'string', format: 'uuid' },
        code: { type: 'string', pattern: '^[A-Z]{3}$' },
        limit: { type: 'integer' },
        page: { type: 'integer', minimum: 1, maximum: 50 },
        pattern: { type: 'string' },
      },
      required: ['at', 'id', 'code', 'limit', 'page', 'pattern'],
      additionalProperties: false,
    });
  });

  test('rejects tuple schemas whose JSON Schema uses prefixItems or non-object items', () => {
    const tupleSchema = z.strictObject({
      range: z.tuple([z.int().nonnegative(), z.int().nonnegative()]),
    });

    expect(() => toRuntimeInputSchema(tupleSchema, 'input')).toThrow(
      /prefixItems|items must be a JSON Schema object/,
    );
  });

  test('allows object properties and default payloads containing items or prefixItems', () => {
    const schema = z.strictObject({
      items: z.array(z.string()),
      prefixItems: z.string(),
      options: z
        .strictObject({
          items: z.array(z.string()),
        })
        .default({ items: [] }),
    });

    expect(toRuntimeInputSchema(schema, 'input')).toEqual({
      type: 'object',
      properties: {
        items: { type: 'array', items: { type: 'string' } },
        prefixItems: { type: 'string' },
        options: {
          type: 'object',
          properties: {
            items: { type: 'array', items: { type: 'string' } },
          },
          required: ['items'],
          additionalProperties: false,
          default: { items: [] },
        },
      },
      required: ['items', 'prefixItems'],
      additionalProperties: false,
    });
  });

  test('assertPortableToolSchema rejects $schema markers and non-object items', () => {
    expect(() =>
      assertPortableToolSchema({ $schema: 'https://json-schema.org/draft/2020-12/schema' }),
    ).toThrow(/\$schema/);
    expect(() => assertPortableToolSchema({ type: 'array', items: [{ type: 'string' }] })).toThrow(
      /items must be a JSON Schema object/,
    );
  });
});

test('returns only bounded error paths and constraints for large invalid payloads', () => {
  const parsed = z
    .array(z.strictObject({ width: z.number().max(80) }))
    .safeParse(Array.from({ length: 50 }, () => ({ width: 110, data: 'PRIVATE'.repeat(10_000) })));
  if (parsed.success) throw new Error('Expected invalid input');
  const error = toolValidationError(parsed.error);
  expect(error.length).toBeLessThanOrEqual(2000);
  expect(error).toContain('0.width');
  expect(error).toContain('80');
  expect(error).toContain('more errors omitted');
  expect(error).not.toContain('PRIVATE');
});
