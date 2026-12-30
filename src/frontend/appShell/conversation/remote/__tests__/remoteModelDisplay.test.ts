import {
  isRemoteLocalNativeProviderId,
  isRemoteNativeModel,
  REMOTE_LOCAL_NATIVE_PROVIDER_PREFIX,
  resolveRemoteModelAvatarProps,
  resolveRemoteModelIconId,
} from '../remoteModelDisplay';

describe('remoteModelDisplay', () => {
  it('identifies desktop local-agent native provider IDs', () => {
    expect(isRemoteLocalNativeProviderId(`${REMOTE_LOCAL_NATIVE_PROVIDER_PREFIX}claude`)).toBe(
      true,
    );
    expect(isRemoteLocalNativeProviderId('openai')).toBe(false);
    expect(isRemoteNativeModel({ providerId: 'custom', source: 'local-native' })).toBe(true);
    expect(isRemoteNativeModel({ providerId: 'openai', source: 'cherry' })).toBe(false);
  });

  it('maps Claude Code CLI short aliases to the Claude icon and preserves explicit iconModelId', () => {
    expect(
      resolveRemoteModelIconId({
        providerId: 'local-agent:claude',
        modelId: 'sonnet',
      }),
    ).toBe('claude');
    expect(
      resolveRemoteModelIconId({
        providerId: 'local-agent:claude',
        modelId: 'opus[1m]',
      }),
    ).toBe('claude');
    expect(
      resolveRemoteModelIconId({
        providerId: 'local-agent:claude',
        modelId: 'haiku-4.5',
      }),
    ).toBe('claude');
    expect(
      resolveRemoteModelIconId({
        providerId: 'local-agent:claude',
        modelId: 'default',
      }),
    ).toBeUndefined();
    expect(
      resolveRemoteModelIconId({
        providerId: 'local-agent:kimi',
        modelId: 'kimi-code/kimi-for-coding',
        iconModelId: 'kimi-k2-8-preview',
      }),
    ).toBe('kimi-k2-8-preview');
  });

  it('attaches fallbackAvatarUri only for native local-agent models', () => {
    const agentAvatarUri = 'file:///cache/claude.webp';

    expect(
      resolveRemoteModelAvatarProps(
        {
          providerId: 'local-agent:claude',
          modelId: 'default',
          name: 'Default',
        },
        agentAvatarUri,
      ),
    ).toEqual({
      model: { providerId: 'local-agent:claude', modelId: 'default', name: 'Default' },
      builtinOnly: true,
      fallbackAvatarUri: agentAvatarUri,
    });

    expect(
      resolveRemoteModelAvatarProps(
        {
          providerId: 'openai',
          modelId: 'gpt-5.4',
          name: 'GPT-5.4',
          providerIconHint: 'openai',
        },
        agentAvatarUri,
      ),
    ).toEqual({
      model: {
        providerId: 'openai',
        modelId: 'gpt-5.4',
        name: 'GPT-5.4',
        providerIconHint: 'openai',
      },
      builtinOnly: true,
      provider: {
        id: 'openai',
        presetProviderId: 'openai',
        logoKey: 'openai',
      },
    });
  });
});
