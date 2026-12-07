import { WebSearchError, WebSearchTransportError } from '@cherrystudio/web-search';

import { HttpError } from '@/backend/services/http';

import { toWebSearchFailure } from '../errors';

test('retains upstream error codes and HTTP status in the existing failure envelope', () => {
  const error = new WebSearchError({
    providerId: 'jina',
    capability: 'fetchUrls',
    kind: 'http',
    code: 'http_error',
    status: 429,
    providerCode: 'RATE_LIMIT',
    message: 'Quota exceeded',
  });
  expect(toWebSearchFailure('https://example.com', error)).toEqual({
    input: 'https://example.com',
    kind: 'http',
    code: 'RATE_LIMIT',
    status: 429,
    message: 'Quota exceeded',
  });
});

test.each(['configuration', 'provider', 'network', 'timeout', 'invalid_response'] as const)(
  'keeps structured %s failures instead of degrading them to unknown',
  (kind) => {
    const error = new WebSearchError({
      providerId: 'exa-mcp',
      capability: 'searchKeywords',
      kind,
      code: 'failure',
      message: 'Failed',
    });
    expect(toWebSearchFailure('query', error)).toMatchObject({ kind, code: 'failure' });
  },
);

test('preserves CONNECTION_RESET from wrapped transport/http cause while keeping generic network_error generic', () => {
  const peerReset = new WebSearchError(
    {
      providerId: 'exa-mcp',
      capability: 'searchKeywords',
      kind: 'network',
      code: 'network_error',
      message: 'exa-mcp searchKeywords failed (network)',
    },
    {
      cause: new WebSearchTransportError('network', 'Web search transport failed (network)', {
        cause: new HttpError('HTTP connection was reset by the peer.', {
          code: 'CONNECTION_RESET',
          kind: 'network',
        }),
      }),
    },
  );
  expect(toWebSearchFailure('query', peerReset)).toEqual({
    input: 'query',
    kind: 'network',
    code: 'CONNECTION_RESET',
    message: 'exa-mcp searchKeywords failed (network): HTTP connection was reset by the peer.',
  });

  const genericNetwork = new WebSearchError(
    {
      providerId: 'exa-mcp',
      capability: 'searchKeywords',
      kind: 'network',
      code: 'network_error',
      message: 'exa-mcp searchKeywords failed (network)',
    },
    {
      cause: new WebSearchTransportError('network', 'Web search transport failed (network)', {
        cause: new HttpError('HTTP request could not reach the server.', {
          code: 'NETWORK_ERROR',
          kind: 'network',
        }),
      }),
    },
  );
  expect(toWebSearchFailure('query', genericNetwork)).toEqual({
    input: 'query',
    kind: 'network',
    code: 'network_error',
    message: 'exa-mcp searchKeywords failed (network)',
  });
});
