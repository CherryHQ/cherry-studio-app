import { WebSearchTransportError } from '@cherrystudio/web-search';
import { AxiosError } from 'axios';

import type { PreferenceService } from '@/backend/data/preference';
import { HttpError } from '@/backend/services/http';
import { mapAxiosError } from '@/backend/services/http/mapAxiosError';
import { WebSearchService, WebSearchServiceDriftError } from '@/backend/services/webSearch';
import { downloadWebPage } from '@/backend/services/webSearch/http/downloadWebPage';
import { mobileWebSearchTransport } from '@/backend/services/webSearch/transport';
import { WebSearchConfigError } from '@/backend/services/webSearch/WebSearchConfigError';
import {
  PreferenceDefaults,
  type PreferenceKeyType,
  type PreferenceSchema,
} from '@/shared/data/preference';
import type { WebSearchFetchUrlsRequest } from '@/shared/data/types/webSearch';

import type { RuntimeJsonValue, RuntimeTool, RuntimeToolResult } from '../../../runtime';
import { createWebTools } from '../webTools';

jest.mock('@/backend/services/webSearch/http/downloadWebPage', () => ({
  downloadWebPage: jest.fn(),
}));
jest.mock('@/backend/services/webSearch/transport', () => ({
  mobileWebSearchTransport: { request: jest.fn() },
}));

const exaIdentity = { kind: 'remote', providerId: 'exa-mcp', isOfficialDirect: true } as const;
const jinaIdentity = { kind: 'remote', providerId: 'jina', isOfficialDirect: true } as const;
const localIdentity = { kind: 'local', providerId: 'fetch' } as const;
const scopedNote = 'Stop using the failed web service for this turn.';
const globalNote = 'Stop web lookups for this turn.';

function localWebSearch() {
  const values: Partial<PreferenceSchema> = {
    ...PreferenceDefaults,
    'chat.web_search.default_fetch_urls_provider': 'fetch',
  };
  return new WebSearchService({
    get: async (key: PreferenceKeyType) => values[key],
  } as PreferenceService);
}

const RESPONSE = {
  query: 'cherry studio',
  results: [{ content: 'Body', title: 'Cherry Studio', url: 'https://example.com/a' }],
};

describe('createWebTools', () => {
  test('assigns distinct service groups for official direct and local identities and forwards frozen providerId + expectedServiceIdentity', async () => {
    const webSearch = createWebSearch({
      searchKeywords: async () => {
        throw new HttpError('rate limited', { kind: 'http', status: 429 });
      },
    });
    for (const [identity, group] of [
      [jinaIdentity, 'web:jina'],
      [localIdentity, 'web:local'],
      [{ ...exaIdentity, providerId: 'exa' } as const, 'web:exa'],
    ] as const) {
      const [search, fetch] = createWebTools({
        webSearch,
        serviceIdentities: {
          searchKeywords: exaIdentity,
          fetchUrls: identity,
        },
      });
      expect(search.failureGroup).toBe('web:exa');
      expect(fetch.failureGroup).toBe(group);
      const result = await execute(search, { query: 'query' });
      expect(result.failure?.failureGroup).toBeUndefined();
      const expectedNote = group === 'web:exa' ? globalNote : scopedNote;
      expect(result.value).toMatchObject({ message: expect.stringContaining(expectedNote) });
      if (group === 'web:exa') {
        expect((result.value as { message: string }).message).not.toContain(scopedNote);
      }
      expect(webSearch.searchKeywords).toHaveBeenLastCalledWith(
        { keywords: ['query'], providerId: 'exa-mcp' },
        { signal: expect.any(AbortSignal), expectedServiceIdentity: exaIdentity },
      );
      await execute(fetch, { urls: ['https://example.com/a'] });
      expect(webSearch.fetchUrls).toHaveBeenLastCalledWith(
        { urls: ['https://example.com/a'], providerId: identity.providerId },
        { signal: expect.any(AbortSignal), expectedServiceIdentity: identity },
      );
    }
    const [search, fetch] = createWebTools({
      webSearch,
      serviceIdentities: {
        searchKeywords: { ...exaIdentity, isOfficialDirect: false },
        fetchUrls: { ...jinaIdentity, isOfficialDirect: false },
      },
    });
    expect([search.failureGroup, fetch.failureGroup]).toEqual(['web', 'web']);
    const result = await execute(search, { query: 'query' });
    expect(result.value).toMatchObject({ message: expect.stringContaining(globalNote) });
    expect(webSearch.searchKeywords).toHaveBeenLastCalledWith(
      { keywords: ['query'], providerId: 'exa-mcp' },
      { signal: expect.any(AbortSignal) },
    );
  });

  test('rethrows WebSearchServiceDriftError instead of recording a web lookup failure', async () => {
    const webSearch = createWebSearch({
      searchKeywords: async () => {
        throw new WebSearchServiceDriftError();
      },
    });
    await expect(execute(toolNamed(webSearch, 'web_search'), { query: 'query' })).rejects.toThrow(
      WebSearchServiceDriftError,
    );
  });

  test.each([
    [
      'keeps identifiable local fetch connection reset scoped to web:local',
      new AxiosError('socket hang up', 'ECONNRESET'),
      undefined,
      scopedNote,
    ],
    [
      'escalates platform-folded generic NETWORK_ERROR on local fetch to global web',
      new AxiosError('Network Error', AxiosError.ERR_NETWORK),
      'web',
      globalNote,
    ],
  ] as const)('%s', async (_name, error, group, note) => {
    jest.mocked(downloadWebPage).mockRejectedValueOnce(mapAxiosError(error));
    const [, fetch] = createWebTools({
      webSearch: localWebSearch(),
      serviceIdentities: { fetchUrls: localIdentity },
    });
    const result = await execute(fetch, { urls: ['https://example.com/a'] });
    expect(result.failure?.failureGroup).toBe(group);
    expect(result.value).toMatchObject({ message: expect.stringContaining(note), status: 'error' });
    if (!group)
      expect((result.value as { message: string }).message).not.toContain(
        'check their network connection',
      );
  });

  test('escalates remote transport network error to global web through the real WebSearchService chain', async () => {
    jest
      .mocked(mobileWebSearchTransport.request)
      .mockRejectedValueOnce(new WebSearchTransportError('network', 'offline'));
    const [search] = createWebTools({
      webSearch: localWebSearch(),
      serviceIdentities: { searchKeywords: exaIdentity },
    });
    const result = await execute(search, { query: 'query' });
    expect(result.failure?.failureGroup).toBe('web');
    expect(result.value).toMatchObject({
      failures: [{ kind: 'network', code: 'network_error' }],
      message: expect.stringContaining(globalNote),
    });
  });

  test('keeps remote transport peer connection reset scoped through the real WebSearchService chain', async () => {
    jest.mocked(mobileWebSearchTransport.request).mockRejectedValueOnce(
      new WebSearchTransportError('network', 'Web search transport failed (network)', {
        cause: mapAxiosError(new AxiosError('socket hang up', 'ECONNRESET')),
      }),
    );
    const [search] = createWebTools({
      webSearch: localWebSearch(),
      serviceIdentities: { searchKeywords: exaIdentity, fetchUrls: jinaIdentity },
    });
    const result = await execute(search, { query: 'query' });
    expect(result.failure?.failureGroup).toBeUndefined();
    expect(result.value).toMatchObject({
      failures: [{ kind: 'network', code: 'CONNECTION_RESET' }],
      message: expect.stringContaining(scopedNote),
    });
    expect((result.value as { message: string }).message).not.toContain(
      'check their network connection',
    );
  });

  test.each([
    [
      'escalates Fake-IP proxy failure to global web even when another URL in the same batch succeeded',
      new Error('Unsafe remote url: DNS resolved to local or private address 198.18.0.1'),
      'web',
      globalNote,
    ],
    [
      'does not escalate generic network error when another URL in the same batch succeeded',
      mapAxiosError(new AxiosError('Network Error', AxiosError.ERR_NETWORK)),
      undefined,
      scopedNote,
    ],
  ] as const)('%s', async (_name, error, group, note) => {
    jest
      .mocked(downloadWebPage)
      .mockResolvedValueOnce({
        url: 'https://example.com/a',
        content: 'Readable page',
        isHtml: false,
      })
      .mockRejectedValueOnce(error);
    const [, fetch] = createWebTools({
      webSearch: localWebSearch(),
      serviceIdentities: { fetchUrls: localIdentity },
    });
    const result = await execute(fetch, {
      urls: ['https://example.com/a', 'https://example.com/b'],
    });
    expect(result.failure?.failureGroup).toBe(group);
    expect(result.value).toMatchObject({
      status: 'partial',
      results: [{ url: 'https://example.com/a', content: 'Readable page' }],
      message: expect.stringContaining(note),
    });
    if (!group) {
      const { message } = result.value as { message: string };
      expect(message).not.toContain('check their network connection');
      expect(message).not.toContain('current network environment');
    }
  });

  test('does not escalate an HTTP 429 to global web when the search query contains Fake-IP diagnostic text', async () => {
    const webSearch = createWebSearch({
      searchKeywords: async () => {
        throw new HttpError('rate limited', { kind: 'http', status: 429 });
      },
    });
    const [search] = createWebTools({
      webSearch,
      serviceIdentities: { searchKeywords: exaIdentity },
    });
    const result = await execute(search, {
      query: 'Unsafe remote url: DNS resolved to local or private address 198.18.0.1',
    });
    expect(result.failure?.failureGroup).toBeUndefined();
    const { message } = result.value as { message: string };
    expect(message).toContain(scopedNote);
    expect(message).not.toContain('check their network connection');
    expect(message).not.toContain('current network environment');
  });

  test('escalates Fake-IP failure even when a long URL truncates the display error text', async () => {
    jest
      .mocked(downloadWebPage)
      .mockResolvedValueOnce({
        url: 'https://example.com/a',
        content: 'Readable page',
        isHtml: false,
      })
      .mockRejectedValueOnce(
        new Error('Unsafe remote url: DNS resolved to local or private address 198.18.0.1'),
      );
    const [, fetch] = createWebTools({
      webSearch: localWebSearch(),
      serviceIdentities: { fetchUrls: localIdentity },
    });
    const result = await execute(fetch, {
      urls: ['https://example.com/a', 'https://example.com/b/' + 'a'.repeat(2_050)],
    });
    const { error, message } = result.value as { error: string; message: string };
    expect(error).toHaveLength('fetch: '.length + 2_000);
    expect(error).not.toContain('198.18.0.1');
    expect(result.value).toMatchObject({
      status: 'partial',
      results: [{ url: 'https://example.com/a', content: 'Readable page' }],
    });
    expect(result.failure?.failureGroup).toBe('web');
    expect(message).toContain('check their network connection');
    expect(message).toContain(globalNote);
  });

  test('returns citable results the renderer and the model both read', async () => {
    const webSearch = createWebSearch({ searchKeywords: async () => RESPONSE });

    const result = await execute(toolNamed(webSearch, 'web_search'), { query: 'cherry studio' });

    expect(webSearch.searchKeywords).toHaveBeenCalledWith(
      { keywords: ['cherry studio'] },
      { signal: expect.any(AbortSignal) },
    );
    expect(result.value).toEqual([
      {
        id: expect.any(String),
        title: 'Cherry Studio',
        url: 'https://example.com/a',
        content: 'Body',
      },
    ]);
    expect(result.artifacts).toEqual([]);
  });

  test('tells the model not to retry when no provider is configured', async () => {
    const webSearch = createWebSearch({
      searchKeywords: async () => {
        throw new WebSearchConfigError('provider_not_configured', 'No provider');
      },
    });

    const result = await execute(toolNamed(webSearch, 'web_search'), { query: 'cherry studio' });

    expect(result.value).toMatchObject({ status: 'error', retryable: false });
    expect(String((result.value as { message: string }).message)).toContain('do not retry');
  });

  test('stops after an unclassified failure and asks for an answer from existing content', async () => {
    const webSearch = createWebSearch({
      searchKeywords: async () => {
        throw new Error('The requested page could not be read');
      },
    });

    const result = await execute(toolNamed(webSearch, 'web_search'), { query: 'cherry studio' });

    expect(result.value).toMatchObject({ status: 'error', retryable: false });
    expect(result.failure?.scope).toBe('tool');
    expect((result.value as { message: string }).message).toContain('content already obtained');
  });

  test('preserves provider and input diagnostics when a lookup fails', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async () => ({
        ...RESPONSE,
        providerId: 'jina',
        capability: 'fetchUrls',
        results: [],
        failures: [
          { input: 'https://example.com', kind: 'http', status: 429, message: 'Too many requests' },
        ],
      }),
    });

    const result = await execute(toolNamed(webSearch, 'web_fetch'), {
      urls: ['https://example.com'],
    });

    expect(result).toMatchObject({
      failure: { scope: 'tool', error: { code: 'web_lookup_failed', retryable: false } },
      value: {
        status: 'error',
        retryable: false,
        providerId: 'jina',
        failures: [{ input: 'https://example.com', kind: 'http', status: 429 }],
      },
    });
    expect(result.failure?.error.message).toContain('jina: https://example.com');
    expect((result.value as { message: string }).message).toContain('Do not retry');
  });

  test('stops network-failed lookups for this turn and explains the connection problem', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async () => {
        throw new HttpError('Jina: Network request failed', { kind: 'network' });
      },
    });

    const result = await execute(toolNamed(webSearch, 'web_fetch'), {
      urls: ['https://example.com'],
    });

    expect(result.failure).toMatchObject({ scope: 'tool', error: { retryable: false } });
    expect(result.value).toMatchObject({
      error: expect.stringContaining('Jina: Network request failed'),
      message: expect.stringContaining('check their network connection'),
    });
    expect((result.value as { message: string }).message).toContain('do not retry automatically');
  });

  test.each(['MCP_INVALID_RESPONSE', 'MCP_TOOL_ERROR'])(
    'stops a provider failure with code %s without changing the query',
    async (code) => {
      const webSearch = createWebSearch({
        searchKeywords: async () => {
          throw new HttpError('Exa MCP failed', { kind: 'invalid_response', code });
        },
      });

      const result = await execute(toolNamed(webSearch, 'web_search'), { query: 'cherry studio' });

      expect(result.failure).toMatchObject({ scope: 'tool', error: { retryable: false } });
    },
  );

  test.each([
    [
      'HTTP 404 (official Jina)',
      jinaIdentity,
      new HttpError('Page not found', { kind: 'http', status: 404 }),
    ],
    [
      'HTTP 410 (official Jina)',
      jinaIdentity,
      new HttpError('Gone', { kind: 'http', status: 410 }),
    ],
    [
      'HTTP 422 (official Jina)',
      jinaIdentity,
      new HttpError("Failed to resolve domain 'bad.example' (EAI_AGAIN)", {
        kind: 'http',
        status: 422,
      }),
    ],
    [
      'HTTP 451 (local fetch)',
      localIdentity,
      new HttpError('Unavailable for legal reasons', {
        kind: 'http',
        status: 451,
        code: 'page_http_error',
      }),
    ],
    [
      'empty_content',
      { kind: 'remote', providerId: 'firecrawl', isOfficialDirect: true } as const,
      new HttpError('Firecrawl returned empty content', {
        kind: 'invalid_response',
        code: 'empty_content',
      }),
    ],
    [
      'extraction_empty',
      localIdentity,
      new HttpError('The downloaded page has no extractable main content.', {
        kind: 'invalid_response',
        code: 'extraction_empty',
      }),
    ],
    [
      'page_content_type',
      localIdentity,
      new HttpError('The URL did not return a supported HTML or text page.', {
        kind: 'invalid_response',
        code: 'page_content_type',
      }),
    ],
    [
      'RESPONSE_TOO_LARGE',
      localIdentity,
      new HttpError('Response exceeded 1048576 bytes', {
        kind: 'invalid_response',
        code: 'RESPONSE_TOO_LARGE',
      }),
    ],
  ] as const)(
    'keeps web_fetch available for other URLs after a target-page %s failure while caching the failed URL',
    async (_label, fetchIdentity, error) => {
      const webSearch = createWebSearch({
        fetchUrls: async ({ urls }) => {
          if (urls[0].endsWith('/missing')) {
            throw error;
          }
          return pageResponse(urls[0]);
        },
      });
      const [, tool] = createWebTools({
        webSearch,
        serviceIdentities: { searchKeywords: exaIdentity, fetchUrls: fetchIdentity },
      });

      const failed = await execute(tool, { urls: ['https://example.com/missing'] });
      const repeated = await execute(tool, { urls: ['https://example.com/missing'] });
      const other = await execute(tool, { urls: ['https://example.com/other'] });

      expect(failed.failure).toMatchObject({
        scope: 'call',
        error: { code: 'web_lookup_failed', retryable: false },
      });
      expect(failed.failure?.failureGroup).toBeUndefined();
      expect((failed.value as { message: string }).message).toContain(
        'you may still call web_fetch for other URLs',
      );
      expect((failed.value as { message: string }).message).not.toContain(scopedNote);
      expect((failed.value as { message: string }).message).not.toContain(globalNote);
      expect(repeated).toEqual(failed);
      expect(other.failure).toBeUndefined();
      expect(other.value).toEqual([
        expect.objectContaining({ url: 'https://example.com/other', content: 'Body' }),
      ]);
      expect(webSearch.fetchUrls).toHaveBeenCalledTimes(2);
    },
  );

  test('keeps local fetch RESPONSE_TOO_LARGE call-scoped through the real localWebSearch chain', async () => {
    jest
      .mocked(downloadWebPage)
      .mockRejectedValueOnce(
        new HttpError('Response exceeded 1048576 bytes', {
          kind: 'invalid_response',
          code: 'RESPONSE_TOO_LARGE',
        }),
      )
      .mockResolvedValueOnce({
        content: 'Small page',
        isHtml: false,
        url: 'https://example.com/ok',
      });
    const [, fetch] = createWebTools({
      webSearch: localWebSearch(),
      serviceIdentities: { searchKeywords: exaIdentity, fetchUrls: localIdentity },
    });

    const oversized = await execute(fetch, { urls: ['https://example.com/huge'] });
    const ok = await execute(fetch, { urls: ['https://example.com/ok'] });

    expect(oversized.failure?.scope).toBe('call');
    expect(ok.failure).toBeUndefined();
    expect(ok.value).toEqual([
      expect.objectContaining({ url: 'https://example.com/ok', content: 'Small page' }),
    ]);
  });

  test('keeps Querit per-page page_fetch_failed errors call-scoped', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async () => ({
        ...RESPONSE,
        providerId: 'querit',
        capability: 'fetchUrls',
        results: [],
        failures: [
          {
            input: 'https://example.com/missing',
            kind: 'provider',
            code: 'page_fetch_failed',
            message: 'Querit failed to fetch page',
          },
        ],
      }),
    });
    const [, fetch] = createWebTools({
      webSearch,
      serviceIdentities: {
        searchKeywords: exaIdentity,
        fetchUrls: { kind: 'remote', providerId: 'querit', isOfficialDirect: true },
      },
    });

    const result = await execute(fetch, { urls: ['https://example.com/missing'] });

    expect(result.failure?.scope).toBe('call');
  });

  test.each([
    [
      'custom apiHost Jina HTTP 404',
      { ...jinaIdentity, isOfficialDirect: false },
      new HttpError('Not found', { kind: 'http', status: 404 }),
      globalNote,
    ],
    [
      'custom apiHost Jina HTTP 422',
      { ...jinaIdentity, isOfficialDirect: false },
      new HttpError('Unprocessable entity', { kind: 'http', status: 422 }),
      globalNote,
    ],
    [
      'POST-RPC firecrawl HTTP 404',
      { kind: 'remote', providerId: 'firecrawl', isOfficialDirect: true } as const,
      new HttpError('Route not found', { kind: 'http', status: 404 }),
      scopedNote,
    ],
    [
      'POST-RPC crawl4ai HTTP 422',
      { kind: 'remote', providerId: 'crawl4ai', isOfficialDirect: true } as const,
      new HttpError('Schema error', { kind: 'http', status: 422 }),
      scopedNote,
    ],
    [
      'POST-RPC exa-mcp HTTP 404',
      exaIdentity,
      new HttpError('Endpoint not found', { kind: 'http', status: 404 }),
      globalNote,
    ],
  ] as const)(
    'stops web_fetch at tool scope for %s instead of treating outer HTTP error as a target page',
    async (_label, fetchIdentity, error, expectedNote) => {
      const webSearch = createWebSearch({
        fetchUrls: async () => {
          throw error;
        },
      });
      const [, fetch] = createWebTools({
        webSearch,
        serviceIdentities: { searchKeywords: exaIdentity, fetchUrls: fetchIdentity },
      });

      const result = await execute(fetch, { urls: ['https://example.com/a'] });

      expect(result.failure?.scope).toBe('tool');
      expect((result.value as { message: string }).message).toContain(expectedNote);
    },
  );

  test('still escalates Fake-IP proxy errors on official Jina HTTP 422 to global web tool scope', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async () => {
        throw new HttpError(
          'Unsafe remote url: DNS resolved to local or private address 198.18.0.1',
          { kind: 'http', status: 422 },
        );
      },
    });
    const [, fetch] = createWebTools({
      webSearch,
      serviceIdentities: { searchKeywords: exaIdentity, fetchUrls: jinaIdentity },
    });

    const result = await execute(fetch, { urls: ['https://example.com/a'] });

    expect(result.failure).toMatchObject({ scope: 'tool', failureGroup: 'web' });
    expect((result.value as { message: string }).message).toContain(globalNote);
  });

  test('still stops the service when a web_fetch batch mixes a target-page 404 with a service-level 429', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async ({ urls }) => {
        if (urls[0].endsWith('/missing')) {
          throw new HttpError('Page not found', { kind: 'http', status: 404 });
        }
        throw new HttpError('Rate limited', { kind: 'http', status: 429 });
      },
    });
    const [, fetch] = createWebTools({
      webSearch,
      serviceIdentities: { searchKeywords: exaIdentity, fetchUrls: jinaIdentity },
    });

    const result = await execute(fetch, {
      urls: ['https://example.com/missing', 'https://example.com/limited'],
    });

    expect(result.failure?.scope).toBe('tool');
    expect((result.value as { message: string }).message).toContain(scopedNote);
  });

  test.each([
    ['HTTP 400', new HttpError('Bad request', { kind: 'http', status: 400 })],
    ['HTTP 401', new HttpError('Unauthorized', { kind: 'http', status: 401 })],
    ['HTTP 403', new HttpError('Forbidden', { kind: 'http', status: 403 })],
    ['HTTP 429', new HttpError('Too many requests', { kind: 'http', status: 429 })],
    ['HTTP 503', new HttpError('Service unavailable', { kind: 'http', status: 503 })],
    [
      'invalid_json',
      new HttpError('Provider returned invalid JSON', {
        kind: 'invalid_response',
        code: 'invalid_json',
      }),
    ],
    [
      'schema_mismatch',
      new HttpError('Provider response validation failed', {
        kind: 'invalid_response',
        code: 'schema_mismatch',
      }),
    ],
    [
      'mcp_invalid_response',
      new HttpError('Exa MCP response parsing failed', {
        kind: 'invalid_response',
        code: 'mcp_invalid_response',
      }),
    ],
  ] as const)(
    'still stops web_fetch at tool scope for service-level %s failures',
    async (_label, error) => {
      const webSearch = createWebSearch({
        fetchUrls: async () => {
          throw error;
        },
      });
      const [, fetch] = createWebTools({
        webSearch,
        serviceIdentities: { searchKeywords: exaIdentity, fetchUrls: jinaIdentity },
      });

      const result = await execute(fetch, { urls: ['https://example.com/a'] });

      expect(result.failure?.scope).toBe('tool');
      expect((result.value as { message: string }).message).toContain(scopedNote);
    },
  );

  test('keeps citable content and failed inputs together when only part of a lookup succeeds', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async ({ urls }) => ({
        ...pageResponse(urls[0]),
        providerId: 'jina',
        capability: 'fetchUrls',
        results: urls[0].endsWith('/a') ? RESPONSE.results : [],
        failures: urls[0].endsWith('/a')
          ? []
          : [{ input: urls[0], kind: 'http', status: 404, message: 'Not found' }],
      }),
    });
    const [, fetch] = createWebTools({
      webSearch,
      serviceIdentities: { searchKeywords: exaIdentity, fetchUrls: jinaIdentity },
    });

    const result = await execute(fetch, {
      urls: ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'],
    });

    expect(result.value).toMatchObject({
      status: 'partial',
      results: [{ id: expect.any(String), content: 'Body', url: 'https://example.com/a' }],
      failures: [
        { input: 'https://example.com/b', status: 404 },
        { input: 'https://example.com/c', status: 404 },
      ],
      retryable: false,
    });
    expect(result.failure?.scope).toBe('call');
  });

  test('retains sources inside an individual partial provider response', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async () => ({
        ...RESPONSE,
        providerId: 'jina',
        capability: 'fetchUrls',
        failures: [
          { input: 'https://example.com/a', kind: 'invalid_response', message: 'Incomplete page' },
        ],
      }),
    });
    const tool = toolNamed(webSearch, 'web_fetch');
    const result = await execute(tool, { urls: ['https://example.com/a'] });
    const repeated = await execute(tool, { urls: ['https://example.com/a'] });

    expect(result.value).toMatchObject({
      status: 'partial',
      results: [{ id: expect.any(String), content: 'Body', url: 'https://example.com/a' }],
      failures: [{ input: 'https://example.com/a', kind: 'invalid_response' }],
    });
    expect(result.failure?.scope).toBe('tool');
    expect(repeated).toEqual(result);
    expect(webSearch.fetchUrls).toHaveBeenCalledTimes(1);
  });

  test('propagates the caller cancellation reason instead of the provider abort error', async () => {
    const controller = new AbortController();
    const reason = new Error('Turn cancelled');
    const abort = new DOMException('Cancelled', 'AbortError');
    const webSearch = createWebSearch({
      fetchUrls: async () => {
        controller.abort(reason);
        throw abort;
      },
    });

    await expect(
      toolNamed(webSearch, 'web_fetch').execute({
        input: { urls: ['https://example.com'] },
        signal: controller.signal,
        toolCallId: 'cancelled',
        turnId: 'turn-1',
      }),
    ).rejects.toBe(reason);
  });

  test('propagates a provider AbortError without manufacturing a lookup failure', async () => {
    const abort = new DOMException('Cancelled', 'AbortError');
    const webSearch = createWebSearch({
      fetchUrls: async () => {
        throw abort;
      },
    });

    await expect(
      execute(toolNamed(webSearch, 'web_fetch'), { urls: ['https://example.com'] }),
    ).rejects.toBe(abort);
  });

  test('reuses concurrent and completed searches, including their citation ids', async () => {
    const webSearch = createWebSearch({});
    const tool = toolNamed(webSearch, 'web_search');
    const [first, concurrent] = await Promise.all([
      execute(tool, { query: 'cherry  studio' }),
      execute(tool, { query: ' cherry studio ' }),
    ]);
    const repeated = await execute(tool, { query: 'cherry studio' });

    expect(webSearch.searchKeywords).toHaveBeenCalledTimes(1);
    expect(concurrent).toEqual(first);
    expect(repeated).toEqual(first);
  });

  test('batches independent lookups and reuses exact citation ids across single and batch calls', async () => {
    const gate = Promise.withResolvers<typeof RESPONSE>();
    const webSearch = createWebSearch({ searchKeywords: () => gate.promise });
    const tool = toolNamed(webSearch, 'web_search');
    const batch = execute(tool, { queries: ['first query', 'second query', 'first  query'] });
    expect(webSearch.searchKeywords).toHaveBeenCalledTimes(2);
    gate.resolve(RESPONSE);
    const first = await execute(tool, { query: 'first query' });
    const second = await execute(tool, { query: 'second query' });
    expect((await batch).value).toEqual([first.value, second.value].flat());
    expect(webSearch.searchKeywords).toHaveBeenCalledTimes(2);
    for (const queries of [[], Array<string>(6).fill('query')]) {
      expect((await execute(tool, { queries })).failure?.scope).toBe('call');
    }
  });

  test('allows a different query and starts fresh in the next turn', async () => {
    const webSearch = createWebSearch({});
    const tool = toolNamed(webSearch, 'web_search');
    await execute(tool, { query: 'cherry studio' });
    await execute(tool, { query: 'cherry studio release date' });
    await execute(toolNamed(webSearch, 'web_search'), { query: 'cherry studio' });

    expect(webSearch.searchKeywords).toHaveBeenCalledTimes(3);
  });

  test.each([400, 401, 403, 404, 422, 429])(
    'does not retry a lookup rejected with HTTP %i',
    async (status) => {
      const webSearch = createWebSearch({
        searchKeywords: async () => {
          throw new HttpError('Provider rejected request', { kind: 'http', status });
        },
      });
      const tool = toolNamed(webSearch, 'web_search');
      const first = await execute(tool, { query: 'cherry studio' });
      const repeated = await execute(tool, { query: 'cherry studio' });

      expect(first.value).toMatchObject({ status: 'error', retryable: false });
      expect(first.failure?.scope).toBe('tool');
      expect(first.value).toMatchObject({
        failures: [expect.objectContaining({ kind: 'http', status })],
      });
      expect(repeated).toEqual(first);
      expect(webSearch.searchKeywords).toHaveBeenCalledTimes(1);
    },
  );

  test('does not retry a transient failure within the turn', async () => {
    const webSearch = createWebSearch({
      searchKeywords: async () => {
        throw new HttpError('Provider unavailable', { kind: 'http', status: 503 });
      },
    });
    const tool = toolNamed(webSearch, 'web_search');
    const first = await execute(tool, { query: 'cherry studio' });
    const repeated = await execute(tool, { query: 'cherry studio' });

    expect(first.value).toMatchObject({ status: 'error', retryable: false });
    expect(first.failure?.scope).toBe('tool');
    expect(repeated).toEqual(first);
    expect(webSearch.searchKeywords).toHaveBeenCalledTimes(1);
  });

  test('allows a failed lookup in the next turn and caches its successful result', async () => {
    let attempts = 0;
    const webSearch = createWebSearch({
      searchKeywords: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new HttpError('Request timed out', { kind: 'http', status: 408 });
        }
        return RESPONSE;
      },
    });
    const tool = toolNamed(webSearch, 'web_search');
    const failed = await execute(tool, { query: 'cherry studio' });
    expect(await execute(tool, { query: 'cherry studio' })).toEqual(failed);
    const nextTurnTool = toolNamed(webSearch, 'web_search');
    const retry = await execute(nextTurnTool, { query: 'cherry studio' });
    const repeated = await execute(nextTurnTool, { query: 'cherry studio' });

    expect(retry.value).toEqual([expect.objectContaining({ content: 'Body' })]);
    expect(repeated).toEqual(retry);
    expect(webSearch.searchKeywords).toHaveBeenCalledTimes(2);
  });

  test('honors cancellation even when the requested result is cached', async () => {
    const webSearch = createWebSearch({});
    const tool = toolNamed(webSearch, 'web_search');
    await execute(tool, { query: 'cherry studio' });
    const controller = new AbortController();
    controller.abort();

    await expect(
      tool.execute({
        input: { query: 'cherry studio' },
        signal: controller.signal,
        toolCallId: 'cancelled-call',
        turnId: 'turn-1',
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(webSearch.searchKeywords).toHaveBeenCalledTimes(1);
  });

  test('rejects a query the model can rewrite instead of calling the provider', async () => {
    const webSearch = createWebSearch({});

    const result = await execute(toolNamed(webSearch, 'web_search'), { query: 'a' });

    expect(webSearch.searchKeywords).not.toHaveBeenCalled();
    expect(result.value).toMatchObject({ status: 'error', retryable: true });
    expect(result.failure?.scope).toBe('call');
  });

  test('fetches known page URLs', async () => {
    const webSearch = createWebSearch({ fetchUrls: async () => RESPONSE });

    const result = await execute(toolNamed(webSearch, 'web_fetch'), {
      urls: ['https://example.com/a'],
    });

    expect(webSearch.fetchUrls).toHaveBeenCalledWith(
      { urls: ['https://example.com/a'] },
      { signal: expect.any(AbortSignal) },
    );
    expect(result.value).toHaveLength(1);
  });

  test('deduplicates URLs and reuses an already fetched batch regardless of order', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async ({ urls }) => pageResponse(urls[0]),
    });
    const tool = toolNamed(webSearch, 'web_fetch');
    const first = await execute(tool, {
      urls: ['https://example.com/a', 'https://example.com/a', 'https://example.com/b'],
    });
    const repeated = await execute(tool, {
      urls: ['https://example.com/b', 'https://example.com/a'],
    });

    expect(webSearch.fetchUrls.mock.calls.map(([request]) => request.urls)).toEqual([
      ['https://example.com/a'],
      ['https://example.com/b'],
    ]);
    expect(repeated).toEqual(first);
  });

  test('retains successful pages and cached failures without retrying a partial batch', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async ({ urls }) => {
        if (urls[0].endsWith('/b')) {
          throw new HttpError('Temporarily unavailable', { kind: 'http', status: 503 });
        }
        return pageResponse(urls[0]);
      },
    });
    const tool = toolNamed(webSearch, 'web_fetch');
    const input = { urls: ['https://example.com/a', 'https://example.com/b'] };
    const first = await execute(tool, input);
    const repeated = await execute(tool, input);

    expect(first.value).toMatchObject({
      status: 'partial',
      results: [expect.objectContaining({ url: input.urls[0] })],
      failures: [expect.objectContaining({ input: input.urls[1], status: 503 })],
      retryable: false,
    });
    expect(first.failure?.scope).toBe('tool');
    expect(repeated).toEqual(first);
    expect(webSearch.fetchUrls.mock.calls.map(([request]) => request.urls)).toEqual([
      [input.urls[0]],
      [input.urls[1]],
    ]);
  });

  test.each([503, 429])(
    'does not retry an HTTP %i page even in overlapping batches',
    async (status) => {
      const webSearch = createWebSearch({
        fetchUrls: async ({ urls }) => {
          if (urls[0].endsWith('/b')) {
            throw new HttpError('Page failed', { kind: 'http', status });
          }
          return pageResponse(urls[0]);
        },
      });
      const tool = toolNamed(webSearch, 'web_fetch');
      const first = await execute(tool, {
        urls: ['https://example.com/a', 'https://example.com/b'],
      });
      await execute(tool, { urls: ['https://example.com/b', 'https://example.com/c'] });
      const repeated = await execute(tool, {
        urls: ['https://example.com/a', 'https://example.com/b'],
      });
      const failed = await execute(tool, { urls: ['https://example.com/b'] });

      expect(repeated).toEqual(first);
      expect(failed.value).toMatchObject({ status: 'error', retryable: false });
      expect(
        webSearch.fetchUrls.mock.calls.filter(([request]) => request.urls[0].endsWith('/b')),
      ).toHaveLength(1);
      expect(webSearch.fetchUrls).toHaveBeenCalledTimes(3);
    },
  );

  test('shares pending page reads across overlapping batches', async () => {
    const webSearch = createWebSearch({ fetchUrls: async ({ urls }) => pageResponse(urls[0]) });
    const tool = toolNamed(webSearch, 'web_fetch');
    const [first, second] = await Promise.all([
      execute(tool, { urls: ['https://example.com/a', 'https://example.com/b'] }),
      execute(tool, { urls: ['https://example.com/b', 'https://example.com/c'] }),
    ]);

    expect(webSearch.fetchUrls).toHaveBeenCalledTimes(3);
    expect((first.value as unknown[])[1]).toEqual((second.value as unknown[])[0]);
  });

  test('bounds combined cached pages without truncating their stored content', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async ({ urls }) => pageResponse(urls[0], '文'.repeat(4_000)),
    });
    const tool = toolNamed(webSearch, 'web_fetch');
    const urls = Array.from({ length: 20 }, (_, index) => `https://example.com/${index}`);
    const batch = await execute(tool, { urls });
    const results = batch.value as {
      content: string;
      id: string;
      url: string;
      truncated: boolean;
    }[];
    expect(results).toHaveLength(20);
    expect(results.every((result) => result.content.length === 800 && result.truncated)).toBe(true);

    const single = await execute(tool, { urls: [urls[0]] });
    expect(single.value).toEqual([
      expect.objectContaining({
        content: '文'.repeat(4_000),
        id: results.find((result) => result.url === urls[0])?.id,
      }),
    ]);
    expect(webSearch.fetchUrls).toHaveBeenCalledTimes(20);
  });

  test('rejects a non-http target before any request', async () => {
    const webSearch = createWebSearch({});

    const result = await execute(toolNamed(webSearch, 'web_fetch'), {
      urls: ['file:///etc/passwd'],
    });

    expect(webSearch.fetchUrls).not.toHaveBeenCalled();
    expect(result.value).toMatchObject({ status: 'error' });
  });

  test('passes the truncated content and marker to the model and persisted tool output', async () => {
    const webSearch = createWebSearch({
      fetchUrls: async () => ({
        ...RESPONSE,
        results: [{ ...RESPONSE.results[0], content: 'Article prefix', truncated: true }],
      }),
    });
    const result = await execute(toolNamed(webSearch, 'web_fetch'), {
      urls: ['https://example.com/a'],
    });

    expect(result.value).toEqual([
      {
        id: expect.any(String),
        title: 'Cherry Studio',
        url: 'https://example.com/a',
        content: 'Article prefix',
        truncated: true,
      },
    ]);
  });

  test('describes both tools with stable built-in refs', () => {
    const tools = createWebTools({ webSearch: createWebSearch({}) });

    expect(tools.map((tool) => tool.ref)).toEqual([
      { source: 'builtin', capabilityId: 'web_search' },
      { source: 'builtin', capabilityId: 'web_fetch' },
    ]);
  });

  test('normalizes empty or null sibling web_search fields and merges concurrent query + queries', async () => {
    const webSearch = createWebSearch({
      searchKeywords: async ({ keywords }: { keywords: string[] }) =>
        ({
          results: keywords.map((keyword: string, index: number) => ({
            title: keyword,
            url: `https://example.com/${index}`,
            content: keyword,
          })),
          query: keywords[0],
        }) as unknown as typeof RESPONSE,
    });
    const search = toolNamed(webSearch, 'web_search');

    await expect(execute(search, { query: '', queries: ['cherry studio'] })).resolves.toMatchObject(
      {
        value: [{ title: 'cherry studio' }],
      },
    );
    await expect(
      execute(search, { query: null, queries: ['cherry mobile'] }),
    ).resolves.toMatchObject({
      value: [{ title: 'cherry mobile' }],
    });
    await expect(execute(search, { query: 'cherry search', queries: [] })).resolves.toMatchObject({
      value: [{ title: 'cherry search' }],
    });
    await expect(
      execute(search, {
        query: 'cherry release',
        queries: ['cherry  release', 'cherry changelog'],
      }),
    ).resolves.toMatchObject({
      value: [{ title: 'cherry release' }, { title: 'cherry changelog' }],
    });
    expect(webSearch.searchKeywords).toHaveBeenLastCalledWith(
      { keywords: ['cherry changelog'] },
      { signal: expect.any(AbortSignal) },
    );

    const emptyBoth = await execute(search, { query: '', queries: [] });
    expect(emptyBoth.failure?.error.code).toBe('invalid_tool_input');
    const missingBoth = await execute(search, {});
    expect(missingBoth.failure?.error.code).toBe('invalid_tool_input');
  });
});

function createWebSearch(overrides: {
  fetchUrls?: (request: WebSearchFetchUrlsRequest) => Promise<typeof RESPONSE>;
  searchKeywords?: (request: { keywords: string[] }) => Promise<typeof RESPONSE>;
}) {
  return {
    fetchUrls: jest.fn(overrides.fetchUrls ?? (async () => RESPONSE)),
    searchKeywords: jest.fn(overrides.searchKeywords ?? (async () => RESPONSE)),
  } as never as Parameters<typeof createWebTools>[0]['webSearch'] & {
    fetchUrls: jest.Mock;
    searchKeywords: jest.Mock;
  };
}

function pageResponse(url: string, content = 'Body'): typeof RESPONSE {
  return { results: [{ content, title: url, url }], query: url };
}

function toolNamed(
  webSearch: Parameters<typeof createWebTools>[0]['webSearch'],
  name: string,
): RuntimeTool {
  const tool = createWebTools({ webSearch }).find((candidate) => candidate.providerName === name);
  if (!tool) {
    throw new Error(`Missing tool: ${name}`);
  }
  return tool;
}

function execute(tool: RuntimeTool, input: RuntimeJsonValue): Promise<RuntimeToolResult> {
  return tool.execute({
    input,
    signal: new AbortController().signal,
    toolCallId: 'call-1',
    turnId: 'turn-1',
  });
}
