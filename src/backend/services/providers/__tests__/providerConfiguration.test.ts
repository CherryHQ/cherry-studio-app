import type { ApiKeyEntry, Provider } from '@/shared/data/types/provider';

import { getProviderConfigurationIssue } from '../providerConfiguration';

it('requires a registered OAuth login and accepts it without database API keys', () => {
  const oauthProvider = {
    id: 'account-instance',
    presetProviderId: 'copilot',
    authType: 'api-key',
    authMethods: ['oauth'],
    defaultChatEndpoint: 'openai-chat-completions',
    endpointConfigs: { 'openai-chat-completions': { baseUrl: 'https://api.githubcopilot.com' } },
  } as Provider;
  expect(getProviderConfigurationIssue(oauthProvider, [])).toBe('missing-oauth');
  expect(getProviderConfigurationIssue(oauthProvider, [], null, true)).toBeNull();
  for (const presetProviderId of ['grok-cli', 'meta']) {
    expect(getProviderConfigurationIssue({ ...oauthProvider, presetProviderId }, [])).toBe(
      'unsupported-auth',
    );
  }
});

it('requires an OIDC sign-in and the address of the user gateway', () => {
  const oidcProvider = {
    id: 'openai-oidc',
    authType: 'api-key',
    authMethods: ['oauth'],
    defaultChatEndpoint: 'openai-chat-completions',
    endpointConfigs: { 'openai-chat-completions': { baseUrl: 'https://gateway.home.test' } },
  } as Provider;
  expect(getProviderConfigurationIssue(oidcProvider, [])).toBe('missing-oauth');
  expect(getProviderConfigurationIssue(oidcProvider, [], null, true)).toBeNull();
  expect(
    getProviderConfigurationIssue({ ...oidcProvider, endpointConfigs: {} }, [], null, true),
  ).toBe('invalid-endpoint');
});

const provider = {
  authType: 'api-key',
  defaultChatEndpoint: 'openai-chat-completions',
  endpointConfigs: { 'openai-chat-completions': { baseUrl: 'https://example.test/v1' } },
} as Provider;
const key: ApiKeyEntry = { id: 'key', key: 'configured', isEnabled: true };

describe('provider configuration prerequisites', () => {
  it('requires real service-account fields while allowing the derived Vertex address', () => {
    const vertex = {
      ...provider,
      authType: 'iam-gcp',
      endpointConfigs: { 'google-generate-content': { adapterFamily: 'google-vertex' } },
    } as Provider;
    const auth = {
      type: 'iam-gcp' as const,
      project: 'my-project',
      location: 'global',
      credentials: {
        client_email: 'svc@example.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nYWJjZA==\n-----END PRIVATE KEY-----',
      },
    };
    expect(getProviderConfigurationIssue(vertex, [], auth)).toBeNull();
    expect(
      getProviderConfigurationIssue(vertex, [], { ...auth, credentials: { unrelated: true } }),
    ).toBe('invalid-service-account');
    expect(getProviderConfigurationIssue(vertex, [], { ...auth, project: '' })).toBe(
      'invalid-service-account',
    );
    expect(
      getProviderConfigurationIssue(vertex, [], {
        ...auth,
        credentials: { ...auth.credentials, client_email: 'svc..invalid@example.com' },
      }),
    ).toBe('invalid-service-account');
    expect(
      getProviderConfigurationIssue(
        {
          ...vertex,
          endpointConfigs: {
            'google-generate-content': {
              baseUrl: 'https://example.com/v1/projects/other/locations/global',
            },
          },
        },
        [],
        auth,
      ),
    ).toBe('invalid-endpoint');
    expect(
      getProviderConfigurationIssue(
        {
          ...vertex,
          endpointConfigs: {
            'google-generate-content': {
              baseUrl: 'https://example.com/v1/projects/other/locations/global',
            },
          },
        },
        [],
        auth,
        false,
        { baseUrl: '' },
      ),
    ).toBeNull();
  });
  it('requires an enabled, non-blank credential when authentication is required', () => {
    expect(getProviderConfigurationIssue(provider, [])).toBe('missing-api-key');
    expect(getProviderConfigurationIssue(provider, [{ ...key, key: '  ' }])).toBe(
      'missing-api-key',
    );
    expect(getProviderConfigurationIssue(provider, [{ ...key, isEnabled: false }])).toBe(
      'disabled-api-keys',
    );
    expect(getProviderConfigurationIssue(provider, [key])).toBeNull();
  });

  it('allows an anonymous provider without a credential', () => {
    expect(getProviderConfigurationIssue({ ...provider, authOptional: true }, [])).toBeNull();
  });

  it('allows version suppression but rejects a complete request path as a base URL', () => {
    const withBaseUrl = (baseUrl: string) => ({
      ...provider,
      endpointConfigs: { 'openai-chat-completions': { baseUrl } },
    });
    expect(
      getProviderConfigurationIssue(withBaseUrl('https://example.test/gateway#'), [key]),
    ).toBeNull();
    expect(
      getProviderConfigurationIssue(withBaseUrl('https://example.test/v1/chat/completions'), [key]),
    ).toBe('invalid-endpoint');
  });

  it('does not substitute a different endpoint for an invalid explicit default', () => {
    expect(
      getProviderConfigurationIssue({ ...provider, defaultChatEndpoint: 'anthropic-messages' }, [
        key,
      ]),
    ).toBe('invalid-endpoint');
    expect(
      getProviderConfigurationIssue(
        {
          ...provider,
          endpointConfigs: { 'openai-chat-completions': { baseUrl: 'file:///private' } },
        },
        [key],
      ),
    ).toBe('invalid-endpoint');
  });
  it('checks the effective model connection independently of the provider default', () => {
    const multiEndpoint = {
      ...provider,
      endpointConfigs: {
        'openai-chat-completions': { baseUrl: 'file:///invalid-default' },
        'anthropic-messages': { baseUrl: 'https://anthropic.example' },
      },
    } as Provider;
    expect(getProviderConfigurationIssue(multiEndpoint, [key])).toBe('invalid-endpoint');
    expect(
      getProviderConfigurationIssue(multiEndpoint, [key], null, false, {
        baseUrl: 'https://anthropic.example',
      }),
    ).toBeNull();
    expect(
      getProviderConfigurationIssue(provider, [key], null, false, {
        baseUrl: 'https://anthropic.example/v1/messages',
      }),
    ).toBe('invalid-endpoint');
    expect(
      getProviderConfigurationIssue(provider, [], null, false, {
        baseUrl: 'https://anthropic.example',
      }),
    ).toBe('missing-api-key');
  });
  it('preserves fully configured cloud authentication instead of requiring an API key', () => {
    expect(
      getProviderConfigurationIssue({ ...provider, authType: 'iam-aws' }, [], {
        type: 'iam-aws',
        region: 'us-east-1',
        accessKeyId: 'access',
        secretAccessKey: 'secret',
      }),
    ).toBeNull();
    expect(
      getProviderConfigurationIssue({ ...provider, authType: 'iam-aws' }, [], {
        type: 'iam-aws',
        region: '',
      }),
    ).toBe('unsupported-auth');
  });
});
