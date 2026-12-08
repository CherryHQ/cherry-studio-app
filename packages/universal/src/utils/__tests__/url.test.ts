import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';

import { getBaseUrl, isHttpUrl } from '../url';

describe('getBaseUrl', () => {
  const google = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
  const anthropic = ENDPOINT_TYPE.ANTHROPIC_MESSAGES;
  const anthropicBaseUrl = 'https://anthropic-proxy.example.com';
  const vertexBaseUrl = 'https://vertex-proxy.example.com';

  test.each([undefined, {}, { baseUrl: '' }])(
    'does not use another URL for Vertex Google with %o',
    (config) => {
      const provider = {
        authType: 'iam-gcp',
        endpointConfigs: {
          ...(config ? { [google]: config } : {}),
          [anthropic]: { baseUrl: anthropicBaseUrl },
        },
      };

      expect(getBaseUrl({ ...provider, defaultChatEndpoint: google })).toBe('');
      expect(getBaseUrl({ ...provider, defaultChatEndpoint: anthropic }, google)).toBe('');
    },
  );

  test('uses the configured Vertex Google URL even when Anthropic is the default', () => {
    const provider = {
      authType: 'iam-gcp',
      defaultChatEndpoint: anthropic,
      endpointConfigs: {
        [google]: { baseUrl: ` ${vertexBaseUrl} ` },
        [anthropic]: { baseUrl: anthropicBaseUrl },
      },
    };

    expect(getBaseUrl(provider, google)).toBe(vertexBaseUrl);
  });

  test.each([
    [{ baseUrl: anthropicBaseUrl }, anthropicBaseUrl],
    [{}, vertexBaseUrl],
  ] as const)(
    'uses the Vertex Anthropic URL or falls back to the default proxy for %o',
    (config, expected) => {
      const provider = {
        authType: 'iam-gcp',
        presetProviderId: 'vertexai',
        defaultChatEndpoint: google,
        endpointConfigs: {
          [google]: { baseUrl: vertexBaseUrl },
          [anthropic]: config,
        },
      };

      expect(getBaseUrl(provider, anthropic)).toBe(expected);
    },
  );
});

describe('isHttpUrl', () => {
  test.each(['https://cherry-ai.com', 'http://localhost:8080/path'])('accepts %s', (value) => {
    expect(isHttpUrl(value)).toBe(true);
  });

  test.each(['file:///tmp/a', 'ftp://example.com', '/relative', 'not a URL'])(
    'rejects %s',
    (value) => {
      expect(isHttpUrl(value)).toBe(false);
    },
  );
});
