import { describe, expect, it } from 'vitest';

import {
  createDoubaoProvider,
  isVolcengineArkBaseUrl,
  stripArkUnsupportedIncludes,
  usesArkImageProtocol,
} from '../ark';

const parse = (body: BodyInit | null | undefined) => JSON.parse(body as string);

describe('stripArkUnsupportedIncludes', () => {
  it('drops the include the Responses adapter pairs with the web_search tool', () => {
    const body = JSON.stringify({
      model: 'doubao-seed-2-1-pro-260628',
      include: ['web_search_call.action.sources', 'reasoning.encrypted_content'],
      tools: [{ type: 'web_search' }],
    });
    expect(parse(stripArkUnsupportedIncludes(body)).include).toEqual([
      'reasoning.encrypted_content',
    ]);
  });

  it('omits include entirely when nothing supported is left', () => {
    const body = JSON.stringify({ include: ['web_search_call.action.sources'] });
    expect(parse(stripArkUnsupportedIncludes(body))).not.toHaveProperty('include');
  });

  it('passes through bodies with no offending include', () => {
    const body = JSON.stringify({ include: ['reasoning.encrypted_content'] });
    expect(stripArkUnsupportedIncludes(body)).toBe(body);
    expect(stripArkUnsupportedIncludes(undefined)).toBeUndefined();
  });
});

describe('usesArkImageProtocol', () => {
  it('matches Doubao presets with OpenAI-wire endpoints even behind custom proxy URLs', () => {
    for (const aiSdkProviderId of [
      'openai-compatible',
      'openai',
      'openai-chat',
      'openai-responses',
    ]) {
      expect(
        usesArkImageProtocol({
          provider: { id: 'doubao-copy', presetProviderId: 'doubao' },
          aiSdkProviderId,
          baseUrl: 'https://proxy.example.com/ark/v1',
        }),
      ).toBe(true);
    }
  });

  it('does not route non-OpenAI adapters such as anthropic even for Doubao presets or Ark hosts', () => {
    expect(
      usesArkImageProtocol({
        provider: { id: 'doubao', presetProviderId: 'doubao' },
        aiSdkProviderId: 'anthropic',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/compatible',
      }),
    ).toBe(false);
    expect(isVolcengineArkBaseUrl('https://ark.cn-beijing.volces.com/api/compatible/v1')).toBe(
      false,
    );
    expect(isVolcengineArkBaseUrl('https://ark.cn-beijing.volces.com/api/v3')).toBe(true);
  });
});

describe('createDoubaoProvider', () => {
  const baseOptions = {
    prompt: 'a fox',
    n: 1,
    size: undefined,
    aspectRatio: undefined,
    seed: undefined,
    providerOptions: {},
    headers: undefined,
    abortSignal: undefined,
    files: undefined,
    mask: undefined,
  };

  it('preserves succeeded images on partial batch failure and captures safe Ark usage tokens', async () => {
    const fetch: typeof globalThis.fetch = async () =>
      Response.json({
        model: 'doubao-seedream-5-0-260128',
        data: [
          { b64_json: 'AQID', size: '2048x2048' },
          {
            error: {
              code: 'OutputImageSensitiveContentDetected',
              message: 'Blocked by safety filter',
            },
          },
        ],
        usage: {
          generated_images: 1,
          input_tokens: -1,
          output_tokens: 16384,
          total_tokens: 16384,
        },
      });

    const provider = createDoubaoProvider({
      apiKey: 'ark-key',
      baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
      fetch,
    });
    const result = await provider.imageModel('doubao-seedream-5-0-260128').doGenerate(baseOptions);

    expect(result.images).toEqual(['AQID']);
    expect(result.usage).toEqual({
      inputTokens: undefined,
      outputTokens: 16384,
      totalTokens: 16384,
    });
    expect(result.warnings).toContainEqual({
      type: 'other',
      message: '1 generated image(s) failed and were omitted.',
    });
  });

  it('preserves proxy url/base64_json responses including text/plain content-type and Response without .body', async () => {
    const originalResponse = globalThis.Response;
    class ReactNativeLikeResponse {
      readonly body = undefined;
      readonly headers: Headers;
      readonly ok: boolean;
      readonly status: number;
      readonly statusText: string;
      private readonly payload: string;

      constructor(body: BodyInit | null | undefined, init?: ResponseInit) {
        this.payload = typeof body === 'string' ? body : '';
        this.status = init?.status ?? 200;
        this.statusText = init?.statusText ?? 'OK';
        this.ok = this.status >= 200 && this.status < 300;
        this.headers = new Headers(init?.headers);
      }

      async text(): Promise<string> {
        return this.payload;
      }
    }

    globalThis.Response = ReactNativeLikeResponse as unknown as typeof Response;
    try {
      for (const { payload, expected, contentType } of [
        {
          payload: {
            data: [{ b64_json: 'AQID' }],
            usage: { output_tokens: 2048, total_tokens: 2048 },
          },
          expected: ['AQID'],
          contentType: 'application/json',
        },
        {
          payload: {
            data: [{ url: 'https://cdn.example.com/a.png' }, { base64_json: 'AQID' }],
            usage: { output_tokens: 4096, total_tokens: 4096 },
          },
          expected: ['https://cdn.example.com/a.png', 'AQID'],
          contentType: 'text/plain; charset=utf-8',
        },
      ]) {
        const provider = createDoubaoProvider({
          apiKey: 'ark-key',
          baseURL: 'https://proxy.example.com/ark/v1',
          fetch: async () =>
            new ReactNativeLikeResponse(JSON.stringify(payload), {
              status: 200,
              headers: { 'content-type': contentType },
            }) as unknown as Response,
        });
        const result = await provider
          .imageModel('doubao-seedream-5-0-260128')
          .doGenerate(baseOptions);

        expect(result.images).toEqual(expected);
        expect(result.usage).toEqual({
          inputTokens: undefined,
          outputTokens: payload.usage.output_tokens,
          totalTokens: payload.usage.total_tokens,
        });
      }

      const failedProvider = createDoubaoProvider({
        apiKey: 'ark-key',
        baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
        fetch: async () =>
          new ReactNativeLikeResponse(
            JSON.stringify({ error: { code: 'InternalServiceError', message: 'Upstream busy' } }),
            { status: 500, statusText: 'Internal Server Error' },
          ) as unknown as Response,
      });
      await expect(
        failedProvider.imageModel('doubao-seedream-5-0-260128').doGenerate(baseOptions),
      ).rejects.toMatchObject({
        message: 'Upstream busy',
        statusCode: 500,
        isRetryable: true,
      });
      const brokenBodyProvider = createDoubaoProvider({
        apiKey: 'ark-key',
        baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
        fetch: async () =>
          ({
            ok: false,
            status: 503,
            statusText: 'Service Unavailable',
            headers: new Headers({ 'x-request-id': 'req-503' }),
            text: async () => {
              throw new Error('socket reset');
            },
          }) as unknown as Response,
      });
      await expect(
        brokenBodyProvider.imageModel('doubao-seedream-5-0-260128').doGenerate(baseOptions),
      ).rejects.toMatchObject({
        statusCode: 503,
        isRetryable: true,
        responseHeaders: { 'x-request-id': 'req-503' },
      });
    } finally {
      globalThis.Response = originalResponse;
    }
  });

  it('rejects malformed data[].url and preserves real HTTP 200 with retryable error classification across mixed failures', async () => {
    const makeProvider = (payload: unknown) =>
      createDoubaoProvider({
        apiKey: 'ark-key',
        baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
        fetch: async () => Response.json(payload),
      });

    await expect(
      makeProvider({
        data: [{ url: 'not-a-url' }],
      })
        .imageModel('doubao-seedream-5-0-260128')
        .doGenerate(baseOptions),
    ).rejects.toMatchObject({
      message: 'Invalid JSON response',
      statusCode: 200,
    });

    await expect(
      makeProvider({
        data: [
          {
            error: {
              code: 'OutputImageSensitiveContentDetected',
              message: 'Blocked by safety filter',
            },
          },
          {
            error: {
              code: 'InternalServiceError',
              message: 'Backend interrupted batch',
            },
          },
        ],
      })
        .imageModel('doubao-seedream-5-0-260128')
        .doGenerate(baseOptions),
    ).rejects.toMatchObject({
      message: 'Backend interrupted batch',
      statusCode: 200,
      isRetryable: true,
      data: {
        error: {
          code: 'InternalServiceError',
        },
      },
    });

    await expect(
      makeProvider({
        data: [
          {
            error: {
              code: 'OutputImageSensitiveContentDetected',
              message: 'Blocked by safety filter',
            },
          },
        ],
      })
        .imageModel('doubao-seedream-5-0-260128')
        .doGenerate(baseOptions),
    ).rejects.toMatchObject({
      message: 'Blocked by safety filter',
      statusCode: 200,
      isRetryable: false,
      data: {
        error: {
          code: 'OutputImageSensitiveContentDetected',
        },
      },
    });

    for (const code of [
      'InternalServiceError',
      'ModelLoading',
      'ServiceConnectionRefused',
      'NoAvailableService',
      'ServerOverloaded',
      'RequestBurstTooFast',
      'ModelAccountConcurrentRequestsLimitExceeded',
    ] as const) {
      await expect(
        makeProvider({
          error: { code },
          data: [],
        })
          .imageModel('doubao-seedream-5-0-260128')
          .doGenerate(baseOptions),
      ).rejects.toMatchObject({
        message: code,
        statusCode: 200,
        isRetryable: true,
        data: { error: { code } },
      });
    }
  });
});
