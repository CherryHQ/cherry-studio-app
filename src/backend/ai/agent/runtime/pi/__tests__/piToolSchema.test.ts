import type { Tool } from '@earendil-works/pi-ai';
import { getCurrentTools, normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import type { SupportedPiApi } from '../piApiAdapters';
import { sanitizePiToolSchemas } from '../piToolSchema';

function sanitize(tool: Tool, api: SupportedPiApi, isGeminiChat = false) {
  return getCurrentTools(
    sanitizePiToolSchemas(normalizeContext({ messages: [], tools: [tool] }), api, isGeminiChat)
      .messages,
  )[0];
}

test.each(['google-generative-ai', 'google-vertex'] as const)(
  '%s expands local references, normalizes nullable types and removes unsupported schema keywords',
  (api) => {
    const parameters = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'urn:example:tool',
      $ref: '#/$defs/root',
      $defs: {
        root: {
          type: 'object',
          minProperties: 1,
          maxProperties: 5,
          additionalProperties: false,
          propertyNames: { pattern: '^a' },
          patternProperties: { '^a': { type: 'string' } },
          required: ['choice', 'missing', 'empty'],
          properties: {
            choice: { anyOf: [{ $ref: '#/definitions/a~1b%20c' }, { type: 'null' }] },
            other: { oneOf: [{ const: 7, exclusiveMinimum: 1, multipleOf: 1 }, { type: 'null' }] },
            minimum: { type: ['string', 'null'] },
            empty: { type: 'object', required: ['missing'] },
            duplicate: { $ref: '#/definitions/a~1b%20c' },
          },
        },
      },
      definitions: { 'a/b c': { type: 'string', const: 'active' } },
    };
    const original = structuredClone(parameters);
    const result = sanitize({ name: 'lookup', description: '', parameters }, api);
    expect(result.parameters).toEqual({
      type: 'object',
      required: ['choice', 'empty'],
      properties: {
        choice: { type: 'string', enum: ['active'], nullable: true },
        other: { enum: [7], nullable: true },
        minimum: { type: 'string', nullable: true },
        empty: { type: 'object', properties: {}, required: [] },
        duplicate: { type: 'string', enum: ['active'] },
      },
    });
    expect(parameters).toEqual(original);
  },
);

test('Gemini expands sibling refs independently and terminates cycles and missing references', () => {
  const node = { $ref: '#/$defs/node', description: 'A nested node' };
  const result = sanitize(
    {
      name: 'lookup',
      description: '',
      parameters: {
        type: 'object',
        properties: { first: node, second: node, unresolved: { $ref: '#/$defs/missing' } },
        $defs: {
          node: { type: 'object', description: 'A node', properties: { child: node } },
        },
      },
    },
    'google-generative-ai',
  );

  const expanded = {
    type: 'object',
    description: 'A nested node',
    properties: { child: { description: 'A nested node' } },
  };
  expect(result.parameters).toEqual({
    type: 'object',
    properties: { first: expanded, second: expanded, unresolved: {} },
  });
});

test('Gemini flattens Pydantic-style and multi-branch allOf schemas while preserving outer metadata', () => {
  const result = sanitize(
    {
      name: 'configure',
      description: '',
      parameters: {
        type: 'object',
        properties: {
          target: {
            description: 'Target config',
            allOf: [
              { $ref: '#/$defs/BaseConfig' },
              {
                properties: { retries: { type: 'integer' } },
                required: ['retries'],
              },
            ],
          },
        },
        $defs: {
          BaseConfig: {
            type: 'object',
            description: 'Default description',
            properties: { host: { type: 'string' } },
            required: ['host'],
          },
        },
      },
    },
    'google-generative-ai',
  );
  expect(result.parameters).toEqual({
    type: 'object',
    properties: {
      target: {
        type: 'object',
        description: 'Target config',
        properties: {
          host: { type: 'string' },
          retries: { type: 'integer' },
        },
        required: ['host', 'retries'],
      },
    },
  });
});

test('Anthropic preserves explicit root properties alongside root combinator branches', () => {
  const result = sanitize(
    {
      name: 'lookup',
      description: '',
      parameters: {
        type: 'object',
        properties: { common: { type: 'string' } },
        oneOf: [
          { properties: { a: { type: 'number' } } },
          { properties: { b: { type: 'boolean' } } },
        ],
      },
    },
    'anthropic-messages',
  );
  expect(result.parameters).toEqual({
    type: 'object',
    properties: {
      common: { type: 'string' },
      a: { type: 'number' },
      b: { type: 'boolean' },
    },
  });
});

test('Anthropic preserves composed fields and nested validators while removing root combinators', () => {
  const result = sanitize(
    {
      name: 'lookup',
      description: '',
      parameters: {
        allOf: [{ properties: { first: { type: 'string' } } }],
        oneOf: [{ properties: { second: { anyOf: [{ type: 'integer' }, { type: 'string' }] } } }],
        anyOf: [{ properties: { third: { type: 'boolean' } } }],
        not: { type: 'array' },
        additionalProperties: false,
      },
    },
    'anthropic-messages',
  );
  expect(result.parameters).toEqual({
    type: 'object',
    properties: {
      first: { type: 'string' },
      second: { anyOf: [{ type: 'integer' }, { type: 'string' }] },
      third: { type: 'boolean' },
    },
    additionalProperties: false,
  });
});

test.each([
  'openai-completions',
  'openai-responses',
  'azure-openai-responses',
  'openai-codex-responses',
] as const)('%s preserves references, additionalProperties and grammar sampling', (api) => {
  const tool: Tool = {
    name: 'query',
    description: '',
    parameters: {
      $schema: 'draft-07',
      type: 'object',
      properties: { $schema: { $ref: '#/$defs/query' } },
      $defs: { query: { type: 'string', pattern: '[' } },
      additionalProperties: { type: 'string' },
    },
    constrainedSampling: {
      type: 'grammar',
      variants: { openai_lark: 'start: "hello"' },
    },
  };
  expect(sanitize(tool, api)).toEqual({
    ...tool,
    parameters: {
      type: 'object',
      properties: { $schema: { $ref: '#/$defs/query' } },
      $defs: { query: { type: 'string' } },
      additionalProperties: { type: 'string' },
    },
  });
});

test('OpenAI strict sampling still belongs to Pi and keeps optional parameters optional locally', () => {
  const constrainedSampling = { type: 'json_schema', strict: 'require' } as const;
  const parameters = {
    type: 'object',
    properties: { pattern: { type: 'string', pattern: '^prefix', minLength: 3 } },
    required: [],
    additionalProperties: false,
  };
  const tool = { name: 'lookup', description: '', parameters, constrainedSampling };
  expect(sanitize(tool, 'openai-responses')).toEqual({
    ...tool,
    parameters: {
      ...parameters,
      properties: { pattern: { type: 'string' } },
    },
  });
  expect(tool.parameters.properties.pattern).toEqual({
    type: 'string',
    pattern: '^prefix',
    minLength: 3,
  });
});

test('removes record key constraints on Gemini chat relays and preserves their value schemas', () => {
  const tool = {
    name: 'lookup',
    description: '',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'object',
          propertyNames: { pattern: '^a' },
          additionalProperties: { type: 'string' },
        },
      },
    },
  };
  expect(sanitize(tool, 'openai-completions', true).parameters).toEqual({
    type: 'object',
    properties: { query: { type: 'object', additionalProperties: { type: 'string' } } },
  });
  expect(sanitize(tool, 'openai-completions').parameters).toEqual(tool.parameters);
});

test('reuses only parameters with the same input identity, API and constraints', () => {
  const tool = {
    name: 'lookup',
    description: '',
    parameters: { type: 'object', properties: { count: { type: 'integer', minimum: 1 } } },
  };
  const api = 'google-generative-ai';
  const first = sanitize(tool, api);
  const second = sanitize({ ...tool, name: 'another' }, api);
  expect(second.name).toBe('another');
  expect(second.parameters).toBe(first.parameters);
  expect(sanitize(tool, api, true).parameters).not.toBe(first.parameters);
  expect(sanitize(tool, 'anthropic-messages').parameters).not.toBe(first.parameters);
  expect(
    sanitize({ ...tool, constrainedSampling: { type: 'json_schema', strict: 'require' } }, api)
      .parameters,
  ).not.toBe(first.parameters);
});

test('collapses legacy Draft 2020-12 and Draft-07 tuple array schemas into object items', () => {
  const tool2020: Tool = {
    name: 'edit_document',
    description: '',
    parameters: {
      type: 'object',
      properties: {
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              anchor: {
                type: 'object',
                properties: {
                  charRange: {
                    type: 'array',
                    prefixItems: [
                      { type: 'integer', minimum: 0 },
                      { type: 'integer', minimum: 0 },
                    ],
                    items: false,
                    minItems: 2,
                    maxItems: 2,
                  },
                },
              },
            },
          },
        },
      },
    },
  };
  const expectedRange = {
    type: 'array',
    items: { type: 'integer', minimum: 0 },
    minItems: 2,
    maxItems: 2,
  };
  const sanitized2020 = sanitize(tool2020, 'openai-completions');
  expect(
    (
      sanitized2020.parameters as {
        properties: {
          edits: {
            items: { properties: { anchor: { properties: { charRange: unknown } } } };
          };
        };
      }
    ).properties.edits.items.properties.anchor.properties.charRange,
  ).toEqual(expectedRange);

  const toolDraft07: Tool = {
    name: 'pair',
    description: '',
    parameters: {
      type: 'object',
      properties: {
        mixed: {
          type: 'array',
          items: [{ type: 'string' }, { type: 'integer', exclusiveMinimum: 0 }],
          additionalItems: false,
          minItems: 2,
          maxItems: 2,
        },
      },
    },
  };
  expect(sanitize(toolDraft07, 'openai-completions').parameters).toEqual({
    type: 'object',
    properties: {
      mixed: {
        type: 'array',
        items: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
        minItems: 2,
        maxItems: 2,
      },
    },
  });
});

test('preserves prefix and tail schemas when normalizing open tuples and boolean items', () => {
  const open2020: Tool = {
    name: 'open_2020',
    description: '',
    parameters: {
      type: 'object',
      properties: {
        tuple: {
          type: 'array',
          prefixItems: [{ type: 'string' }],
          items: { type: 'number' },
        },
        booleanItems: {
          type: 'array',
          items: false,
        },
      },
    },
  };
  expect(sanitize(open2020, 'openai-completions').parameters).toEqual({
    type: 'object',
    properties: {
      tuple: {
        type: 'array',
        items: { anyOf: [{ type: 'string' }, { type: 'number' }] },
      },
      booleanItems: {
        type: 'array',
        items: {},
      },
    },
  });

  const openDraft07: Tool = {
    name: 'open_draft07',
    description: '',
    parameters: {
      type: 'object',
      properties: {
        tuple: {
          type: 'array',
          items: [{ type: 'string' }],
          additionalItems: { type: 'integer', exclusiveMinimum: 0 },
        },
      },
    },
  };
  const expectedDraft07 = {
    type: 'object',
    properties: {
      tuple: {
        type: 'array',
        items: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
      },
    },
  };
  expect(sanitize(openDraft07, 'openai-completions').parameters).toEqual(expectedDraft07);
  expect(sanitize(openDraft07, 'google-generative-ai').parameters).toEqual(expectedDraft07);
});

test('degrades Gemini-incompatible enum and const shapes into descriptions while preserving compatible ones', () => {
  const tool: Tool = {
    name: 'inspect',
    description: '',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'number', const: 'auto' },
        cursor: { type: 'string', const: null },
        scope: { type: ['string', 'null'], const: null },
        filter: { description: 'Filter.', const: { kind: 'all' } },
        tags: { const: ['a'] },
        empty: { enum: [] },
        mixed: { enum: ['a', 1] },
        status: { type: 'string', enum: ['ready', 'busy'] },
        optional: { enum: ['a', null] },
      },
    },
  };

  expect(sanitize(tool, 'google-generative-ai').parameters).toEqual({
    type: 'object',
    properties: {
      mode: { type: 'number', description: 'Required value (JSON): "auto".' },
      cursor: { type: 'string', description: 'Required value (JSON): null.' },
      scope: { type: 'string', nullable: true, description: 'Required value (JSON): null.' },
      filter: {
        type: 'object',
        properties: {},
        description: 'Filter. Required value (JSON): {"kind":"all"}.',
      },
      tags: { type: 'string', description: 'Required value (JSON): ["a"].' },
      empty: { type: 'string', description: 'Original enum values (JSON): [].' },
      mixed: { type: 'string', description: 'Original enum values (JSON): ["a",1].' },
      status: { type: 'string', enum: ['ready', 'busy'] },
      optional: { enum: ['a'], nullable: true },
    },
  });
  expect(sanitize(tool, 'openai-completions').parameters).toEqual(tool.parameters);
  expect(sanitize(tool, 'anthropic-messages').parameters).toEqual(tool.parameters);
});
