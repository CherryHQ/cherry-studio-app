import { validateToolArguments } from '@earendil-works/pi-ai/utils/validation';

import { createWebTools } from '../../../tools/web/webTools';
import type { RuntimeTool, RuntimeWebTools } from '../../types';
import {
  applyPiWebTools,
  isPiNativeWebActivity,
  resolvePiWebToolRoutes,
  selectPiClientTools,
} from '../piWebTools';

const policy: RuntimeWebTools = {
  modelTools: 'preferred' as const,
  clientSearchAvailable: true,
  clientFetchAvailable: true,
};
const native = { search: true, fetch: true, functionToolMixing: true };
const tool = (name: string, approval: RuntimeTool['approval'] = 'auto'): RuntimeTool => ({
  ref: { source: 'builtin', capabilityId: name },
  providerName: name,
  displayName: name,
  description: name,
  inputSchema: { type: 'object' },
  approval,
  execute: async () => ({ value: [], artifacts: [] }),
});
const tools = [tool('web_search'), tool('web_fetch')];

test.each(['deepseek-chat', 'deepseek-messages', 'deepseek-responses'] as const)(
  'declares only the permitted DeepSeek web capability for %s',
  (dialect) => {
    const body = { tools: [], temperature: 0.3 };
    expect(applyPiWebTools(body, dialect, { search: 'none', fetch: 'server' })).toEqual({
      ...body,
      tools: [
        {
          type: 'deepseek_read_url',
          ...(dialect === 'deepseek-messages' ? { name: 'deepseek_read_url' } : {}),
        },
      ],
    });
    expect(applyPiWebTools(body, dialect, { search: 'client', fetch: 'none' })).toBe(body);
  },
);

test('commits DeepSeek Chat native calls before answer text prevents credential replay', () => {
  expect(
    isPiNativeWebActivity({
      choices: [
        {
          delta: {},
          server_tool_event: { type: 'call_started', step: 0, call: { id: 'search-1' } },
        },
      ],
    }),
  ).toBe(true);
  expect(
    isPiNativeWebActivity({
      choices: [{ delta: { server_tool_calls: [{ index: 0, calls: [] }] } }],
    }),
  ).toBe(true);
  expect(isPiNativeWebActivity({ choices: [{ delta: { content: '' } }] })).toBe(false);
});

describe('Pi web tool selection', () => {
  test.each(['deepseek-chat', 'deepseek-messages', 'deepseek-responses'] as const)(
    'selects compatible DeepSeek web routes before sending %s',
    (dialect) => {
      const deepseek = { ...native, dialect, functionToolMixing: false };
      const standard = [...tools, tool('read_file')];
      const external = resolvePiWebToolRoutes(policy, deepseek, standard);
      expect(external).toEqual({ search: 'client', fetch: 'client' });
      expect(selectPiClientTools(standard, external)).toEqual(standard);
      expect(
        resolvePiWebToolRoutes(
          { ...policy, clientSearchAvailable: false, clientFetchAvailable: false },
          deepseek,
          standard,
        ),
      ).toEqual({ search: 'none', fetch: 'none' });

      for (const declared of [tools, []]) {
        const routes = resolvePiWebToolRoutes(policy, deepseek, declared);
        expect(routes).toEqual({ search: 'server', fetch: 'server' });
        expect(selectPiClientTools(declared, routes)).toEqual([]);
      }
    },
  );

  test.each([
    ['preferred', { search: 'server', fetch: 'server' }],
    ['fallback', { search: 'client', fetch: 'client' }],
  ] as const)(
    'selects one source per capability for model preference %s',
    (modelTools, expected) => {
      const routes = resolvePiWebToolRoutes({ ...policy, modelTools }, native, tools);
      expect(routes).toEqual(expected);
      expect(selectPiClientTools(tools, routes)).toHaveLength(modelTools === 'preferred' ? 0 : 2);
    },
  );

  test('combines native search with external page reading when the adapter allows functions', () => {
    expect(resolvePiWebToolRoutes(policy, { ...native, fetch: false }, tools)).toEqual({
      search: 'server',
      fetch: 'client',
    });
  });

  test('falls back before sending when the preferred external service lacks configuration', () => {
    expect(
      resolvePiWebToolRoutes(
        { ...policy, modelTools: 'fallback' as const, clientSearchAvailable: false },
        native,
        tools,
      ),
    ).toEqual({ search: 'server', fetch: 'client' });
  });

  test('falls back to the authorized client or no search for an incompatible effort', () => {
    const unsupported = {
      ...native,
      search: false,
      fetch: false,
      dialect: 'openai-responses' as const,
    };
    for (const clientSearchAvailable of [true, false]) {
      const routes = resolvePiWebToolRoutes(
        { ...policy, clientSearchAvailable },
        unsupported,
        tools,
      );
      expect(routes.search).toBe(clientSearchAvailable ? 'client' : 'none');
    }
    expect(resolvePiWebToolRoutes(policy, unsupported, []).search).toBe('none');
  });

  test('keeps unsupported endpoints external and never enables native tools without Host policy', () => {
    expect(resolvePiWebToolRoutes(policy, undefined, tools)).toEqual({
      search: 'client',
      fetch: 'client',
    });
    expect(resolvePiWebToolRoutes(undefined, native, [])).toEqual({
      search: 'client',
      fetch: 'client',
    });
    expect(applyPiWebTools({}, undefined, { search: 'server', fetch: 'none' })).toEqual({});
  });

  test('keeps per-call approval and explicit denies effective', () => {
    expect(
      resolvePiWebToolRoutes(policy, native, [
        tool('web_search', 'ask'),
        tool('web_fetch', 'deny'),
      ]),
    ).toEqual({ search: 'client', fetch: 'none' });
    expect(
      resolvePiWebToolRoutes({ ...policy, clientSearchAvailable: false }, native, [
        tool('web_search', 'ask'),
      ]).search,
    ).toBe('none');
  });

  test('older Gemini falls back when another function is in the request', () => {
    const routes = resolvePiWebToolRoutes(policy, { ...native, functionToolMixing: false }, [
      ...tools,
      tool('read_file'),
    ]);
    expect(routes).toEqual({ search: 'client', fetch: 'client' });
  });

  test.each(['qwen-anthropic', 'dashscope', 'dashscope-responses'] as const)(
    'pairs %s fetch with search while respecting approvals and denies',
    (dialect) => {
      const qwen = { ...native, dialect };
      const preferClient = {
        ...policy,
        modelTools: 'fallback' as const,
        clientFetchAvailable: false,
      };
      expect(resolvePiWebToolRoutes(preferClient, qwen, tools)).toEqual({
        search: 'server',
        fetch: 'server',
      });
      for (const approval of ['ask', 'deny'] as const) {
        const guarded = [tool('web_search', approval), tool('web_fetch')];
        expect(resolvePiWebToolRoutes(policy, qwen, guarded)).toEqual({
          search: approval === 'ask' ? 'client' : 'none',
          fetch: 'client',
        });
        expect(resolvePiWebToolRoutes(preferClient, qwen, guarded).fetch).toBe('none');
      }
    },
  );

  test('does not mix native and external web tools on older Gemini', () => {
    expect(
      resolvePiWebToolRoutes(policy, { ...native, fetch: false, functionToolMixing: false }, tools),
    ).toEqual({ search: 'client', fetch: 'client' });
    expect(resolvePiWebToolRoutes(policy, { ...native, functionToolMixing: false }, tools)).toEqual(
      { search: 'server', fetch: 'server' },
    );
  });

  test('external-first retains the no-mixing coverage override and tie preference', () => {
    const fallback = { ...policy, modelTools: 'fallback' as const, clientFetchAvailable: false };
    const noMixing = { ...native, functionToolMixing: false };
    expect(resolvePiWebToolRoutes(fallback, noMixing, tools)).toEqual({
      search: 'server',
      fetch: 'server',
    });
    expect(resolvePiWebToolRoutes(fallback, { ...noMixing, search: false }, tools)).toEqual({
      search: 'client',
      fetch: 'none',
    });
    expect(
      resolvePiWebToolRoutes(
        { ...fallback, modelTools: 'preferred' },
        { ...noMixing, search: false },
        tools,
      ),
    ).toEqual({ search: 'none', fetch: 'server' });
  });

  test('does not advertise unconfigured services when neither path is available', () => {
    const routes = resolvePiWebToolRoutes(
      { ...policy, clientSearchAvailable: false, clientFetchAvailable: false },
      undefined,
      tools,
    );
    expect(routes).toEqual({ search: 'none', fetch: 'none' });
    expect(selectPiClientTools(tools, routes)).toEqual([]);
  });
});

describe('native request adapters', () => {
  const routes = { search: 'server', fetch: 'server' } as const;
  const functions = [{ type: 'function', name: 'read_file' }];

  test('retain function tools and generation parameters', () => {
    expect(applyPiWebTools({ tools: functions }, 'openai-responses', routes)).toEqual({
      tools: [...functions, { type: 'web_search' }],
    });
    expect(applyPiWebTools({ tools: functions }, 'openai-preview', routes)).toEqual({
      tools: [...functions, { type: 'web_search_preview' }],
    });
    expect(applyPiWebTools({}, 'xai', routes)).toEqual({
      tools: [
        { type: 'web_search', enable_image_understanding: true },
        { type: 'x_search', enable_image_understanding: true },
      ],
    });
    const none = { search: 'none', fetch: 'none' } as const;
    const request = { tools: functions };
    expect(applyPiWebTools(request, 'openai-responses', none)).toBe(request);
  });

  test('Gemini turns on server-side tool invocations only beside functions', () => {
    const alone = { model: 'gemini-2.5-flash', config: { temperature: 0.5 } };
    expect(applyPiWebTools(alone, 'google', routes)).toEqual({
      ...alone,
      config: { temperature: 0.5, tools: [{ googleSearch: {} }, { urlContext: {} }] },
    });
    const declarations = { functionDeclarations: [{ name: 'read_file' }] };
    expect(
      applyPiWebTools(
        {
          config: { tools: [declarations], toolConfig: { functionCallingConfig: { mode: 'ANY' } } },
        },
        'google',
        { search: 'server', fetch: 'client' },
      ),
    ).toEqual({
      config: {
        tools: [declarations, { googleSearch: {} }],
        toolConfig: {
          functionCallingConfig: { mode: 'ANY' },
          includeServerSideToolInvocations: true,
        },
      },
    });
  });

  test('Anthropic adds versioned server tools and the beta its page reader needs', () => {
    expect(applyPiWebTools({ tools: functions, betas: ['existing'] }, 'anthropic', routes)).toEqual(
      {
        tools: [
          ...functions,
          { type: 'web_search_20250305', name: 'web_search', max_uses: 5 },
          {
            type: 'web_fetch_20250910',
            name: 'web_fetch',
            max_uses: 5,
            max_content_tokens: 4_000,
          },
        ],
        betas: ['existing', 'web-fetch-2025-09-10'],
      },
    );
    expect(applyPiWebTools({}, 'anthropic', { search: 'server', fetch: 'client' })).toEqual({
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
    });
  });

  test('Chat Completions hosts use their own search switch', () => {
    const search = { search: 'server', fetch: 'client' } as const;
    expect(applyPiWebTools({ tools: functions }, 'zhipu', search)).toEqual({
      tools: [
        ...functions,
        {
          type: 'web_search',
          web_search: { enable: true, search_engine: 'search_pro', search_result: true },
        },
      ],
    });
    expect(applyPiWebTools({ model: 'qwen-plus' }, 'dashscope', search)).toEqual({
      model: 'qwen-plus',
      enable_search: true,
      search_options: { enable_source: true },
    });
    expect(applyPiWebTools({ model: 'qwen3-max' }, 'dashscope', search)).toMatchObject({
      search_options: { search_strategy: 'agent' },
    });
    expect(applyPiWebTools({}, 'openrouter', search)).toEqual({
      tools: [{ type: 'openrouter:web_search' }],
    });
    const sonar = { model: 'sonar' };
    expect(applyPiWebTools(sonar, 'perplexity', search)).toBe(sonar);
  });

  test('uses agent_max for DashScope Chat fetch and keeps tools available for functions', () => {
    const body = { model: 'qwen3-max', tools: functions };
    const request = applyPiWebTools(body, 'dashscope', routes);
    expect(request).toEqual({
      ...body,
      enable_search: true,
      search_options: { enable_source: true, search_strategy: 'agent_max' },
    });
    expect(applyPiWebTools(body, 'dashscope', { search: 'none', fetch: 'server' })).toBe(body);
  });

  test('uses bare DashScope Responses tools and pairs extraction with authorized search', () => {
    const body = { tools: functions, reasoning: { effort: 'high' } };
    expect(applyPiWebTools(body, 'dashscope-responses', routes)).toEqual({
      ...body,
      tools: [...functions, { type: 'web_search' }, { type: 'web_extractor' }],
    });
    expect(
      applyPiWebTools(body, 'dashscope-responses', { search: 'server', fetch: 'client' }),
    ).toEqual({
      ...body,
      tools: [...functions, { type: 'web_search' }],
    });
    expect(applyPiWebTools(body, 'dashscope-responses', { search: 'none', fetch: 'server' })).toBe(
      body,
    );
    expect(
      isPiNativeWebActivity({
        type: 'response.output_item.added',
        item: { type: 'web_extractor_call' },
      }),
    ).toBe(true);
  });

  test('Qwen Anthropic adds its system identifier without changing cached prompt blocks', () => {
    const system = [
      { type: 'text', text: 'User instructions', cache_control: { type: 'ephemeral' } },
    ];
    const body = { system, tools: functions, temperature: 0.5 };
    const prepared = applyPiWebTools(body, 'qwen-anthropic', routes) as typeof body;
    expect(prepared).toMatchObject({
      system: [{ type: 'text', text: 'x-anthropic-billing-header: cc_entrypoint=cli;' }, ...system],
      temperature: 0.5,
      tools: expect.arrayContaining([
        ...functions,
        expect.objectContaining({ name: 'web_search' }),
        expect.objectContaining({ name: 'web_fetch' }),
      ]),
    });
    expect(body.system).toEqual(system);
    expect((applyPiWebTools(prepared, 'qwen-anthropic', routes) as typeof body).system).toEqual(
      prepared.system,
    );
    expect(applyPiWebTools(body, 'qwen-anthropic', { search: 'none', fetch: 'server' })).toBe(body);
    expect(applyPiWebTools(body, 'qwen-anthropic', { search: 'client', fetch: 'client' })).toBe(
      body,
    );
    expect((applyPiWebTools(body, 'anthropic', routes) as typeof body).system).toBe(system);
  });

  test.each([
    ['qwen3.8-flash', undefined],
    ['qwen3.8-max', undefined],
    ['qwen3.8-omni-flash', 'agent'],
    ['qwen3.7-plus', 'agent'],
  ])('uses QwenCloud search strategy for %s', (model, strategy) => {
    expect(applyPiWebTools({ model }, 'qwencloud', { search: 'server', fetch: 'client' })).toEqual({
      model,
      enable_search: true,
      search_options: { ...(strategy ? { search_strategy: strategy } : {}) },
    });
  });
});

describe('disabled web policy', () => {
  const disabled = { ...policy, modelTools: 'disabled' as const };
  test.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])(
    'disabled never uses native fallback for readiness %s/%s',
    (clientSearchAvailable, clientFetchAvailable) => {
      const routes = resolvePiWebToolRoutes(
        { ...disabled, clientSearchAvailable, clientFetchAvailable },
        native,
        tools,
      );
      expect(routes).toEqual({
        search: clientSearchAvailable ? 'client' : 'none',
        fetch: clientFetchAvailable ? 'client' : 'none',
      });
    },
  );
  test.each([
    ['no refs', [tool('read_file')], { search: 'none', fetch: 'none' }],
    ['search-only', [tools[0]!], { search: 'client', fetch: 'none' }],
    ['fetch-only', [tools[1]!], { search: 'none', fetch: 'client' }],
    ['tools=[]', [], { search: 'none', fetch: 'none' }],
  ] as const)(
    'disabled does not enable native tools for missing references (%s)',
    (_name, refs, expected) => {
      const routes = resolvePiWebToolRoutes(disabled, native, refs);
      expect(routes).toEqual(expected);
      expect(selectPiClientTools(refs, routes)).toEqual(refs);
    },
  );
  test.each([
    [true, false],
    [false, true],
  ])(
    'disabled cannot be overridden by coverage selection (%s/%s)',
    (clientSearchAvailable, clientFetchAvailable) => {
      expect(
        resolvePiWebToolRoutes(
          { ...disabled, clientSearchAvailable, clientFetchAvailable },
          { ...native, functionToolMixing: false },
          tools,
        ),
      ).toEqual({
        search: clientSearchAvailable ? 'client' : 'none',
        fetch: clientFetchAvailable ? 'client' : 'none',
      });
    },
  );
  test('disabled cannot trigger Qwen native fetch/search pairing', () => {
    expect(
      resolvePiWebToolRoutes(
        { ...disabled, clientFetchAvailable: false },
        { ...native, dialect: 'qwen-anthropic' },
        tools,
      ),
    ).toEqual({ search: 'client', fetch: 'none' });
  });
  test('disabled preserves external ask, denies, and unrelated functions', () => {
    const refs = [tool('web_search', 'ask'), tool('web_fetch', 'deny'), tool('read_file')];
    const routes = resolvePiWebToolRoutes(disabled, native, refs);
    expect(routes).toEqual({ search: 'client', fetch: 'none' });
    expect(selectPiClientTools(refs, routes)).toEqual([refs[0], refs[2]]);
  });

  test('validates web_search empty sibling fields through Pi validateToolArguments before execution', async () => {
    const searchKeywords = jest.fn(async ({ keywords }: { keywords: string[] }) => ({
      results: keywords.map((keyword, index) => ({
        title: keyword,
        url: `https://example.com/${index}`,
        content: keyword,
      })),
      query: keywords[0],
    }));
    const webSearch = createWebTools({
      webSearch: {
        searchKeywords: searchKeywords as never,
        fetchUrls: jest.fn() as never,
      },
    }).find((candidate) => candidate.providerName === 'web_search')!;

    for (const args of [
      { query: '', queries: ['cherry studio'] },
      { query: null, queries: ['cherry mobile'] },
      { query: 'cherry search', queries: [] },
      { query: 'cherry release', queries: ['cherry release', 'cherry changelog'] },
    ]) {
      const validated = validateToolArguments(
        {
          name: webSearch.providerName,
          description: webSearch.description,
          parameters: webSearch.inputSchema as Record<string, unknown>,
        },
        { type: 'toolCall', id: 'call-1', name: webSearch.providerName, arguments: args },
      );
      const result = await webSearch.execute({
        input: validated as never,
        signal: new AbortController().signal,
        toolCallId: 'call-1',
        turnId: 'turn-1',
      });
      expect(result.failure).toBeUndefined();
    }
    expect(searchKeywords.mock.calls.map(([req]) => req.keywords)).toEqual([
      ['cherry studio'],
      ['cherry mobile'],
      ['cherry search'],
      ['cherry release'],
      ['cherry changelog'],
    ]);
  });
});
