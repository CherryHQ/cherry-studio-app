import { describe, expect, it } from 'vitest';

import { isVolcengineArkBaseUrl, stripArkUnsupportedIncludes, usesArkImageProtocol } from '../ark';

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
  it.each(['openai-compatible', 'openai', 'openai-chat', 'openai-responses'])(
    'uses the Doubao preset on %s proxies',
    (aiSdkProviderId) => {
      const connection = { aiSdkProviderId, baseUrl: 'https://proxy.example.com/ark/v1' };
      expect(usesArkImageProtocol({ ...connection, provider: { id: 'doubao' } })).toBe(true);
      expect(
        usesArkImageProtocol({
          ...connection,
          provider: { id: 'doubao-copy', presetProviderId: 'doubao' },
        }),
      ).toBe(true);
    },
  );

  it.each(['https://proxy.example.com/v1', 'https://ark.cn-beijing.volces.com/api/v3'])(
    'respects an explicit enterprise preset even when its id is doubao at %s',
    (baseUrl) => {
      expect(
        usesArkImageProtocol({
          provider: { id: 'doubao', presetProviderId: 'openai' },
          aiSdkProviderId: 'openai',
          baseUrl,
        }),
      ).toBe(false);
    },
  );

  it('excludes Anthropic by both adapter and path', () => {
    const provider = { id: 'doubao' };
    const baseUrl = 'https://ark.cn-beijing.volces.com/api/compatible/v1';
    expect(isVolcengineArkBaseUrl(baseUrl)).toBe(false);
    expect(usesArkImageProtocol({ provider, aiSdkProviderId: 'openai', baseUrl })).toBe(false);
    expect(
      usesArkImageProtocol({
        provider,
        aiSdkProviderId: 'anthropic',
        baseUrl: 'https://proxy.example.com/v1',
      }),
    ).toBe(false);
  });

  it.each([
    ['https://ark.cn-beijing.volces.com/api/v3', true],
    ['https://ark.ap-southeast.bytepluses.com/api/v3', true],
    ['https://ark.cn-beijing.volces.com.example.com/api/v3', false],
    ['https://other.volces.com/api/v3', false],
    ['not-a-url', false],
  ] as const)('recognizes custom Ark hosts at %s', (baseUrl, expected) => {
    expect(
      usesArkImageProtocol({
        provider: { id: 'custom' },
        aiSdkProviderId: 'openai-compatible',
        baseUrl,
      }),
    ).toBe(expected);
  });
});
