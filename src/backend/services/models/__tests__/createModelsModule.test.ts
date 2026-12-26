import { materializeRemoteModels } from '@/backend/data/services/materializeRemoteModels';
import { providerRegistryService } from '@/backend/data/services/providerRegistry';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import type { ModelsModule } from '@/shared/contracts/models';
import { ModelPullError, ModelPullTimeoutError } from '@/shared/contracts/models';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { ProviderSetupError } from '@/shared/contracts/providers';
import {
  createUniqueModelId,
  type Model,
  MODEL_CAPABILITY,
  type UniqueModelId,
} from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import { createModelsModule, type ModelsModuleDependencies } from '..';

const provider = {
  id: 'openai',
  isEnabled: false,
  authType: 'api-key',
  defaultChatEndpoint: 'openai-chat-completions',
  endpointConfigs: { 'openai-chat-completions': { baseUrl: 'https://example.test/v1' } },
} as Provider;

function model(modelId: string, overrides: Partial<Model> = {}): Model {
  const providerId = overrides.providerId ?? 'openai';
  return {
    capabilities: [],
    id: createUniqueModelId(providerId, modelId),
    isDeprecated: false,
    isEnabled: true,
    isHidden: false,
    modelId,
    name: modelId,
    providerId,
    supportsStreaming: true,
    ...overrides,
  };
}

function createSubject(overrides: Partial<ModelsModuleDependencies> = {}) {
  const dependencies: ModelsModuleDependencies = {
    checkChatModel: jest.fn(async () => ({ status: 'success' as const, latency: 10 })),
    ai: {
      listModels: jest.fn(async () => ({ models: [], isComplete: true })),
    },
    isSystemSupportedModel: jest.fn(() => true),
    materializeRemoteModels: (_provider, models) => models as Model[],
    models: {
      get: jest.fn(async (id: UniqueModelId) => model(id.split('::')[1] ?? id)),
      list: jest.fn(async () => []),
      reconcile: jest.fn(async (_providerId, input) => ({
        added: input.toAdd.map((item) => model(item.modelId)),
        removedIds: input.toRemove,
      })),
    },
    providers: {
      auth: async () => null,
      get: jest.fn(async () => provider),
      keys: jest.fn(async () => [{ id: 'key-1', key: 'configured', isEnabled: true }]),
    },
    ...overrides,
  };
  const backend: ModelsModule = createModelsModule(dependencies);
  return { backend, dependencies };
}

describe('createModelsModule', () => {
  it('refreshes discovered defaults before saving an older preview and preserves custom metadata', async () => {
    const oldPreview = model('known', { presetModelId: 'known', maxOutputTokens: 16384 });
    const custom = model('custom', { name: 'My model', maxOutputTokens: 4096 });
    const { backend, dependencies } = createSubject({
      materializeRemoteModels: (_provider, previews) =>
        previews.map((preview) =>
          preview.modelId === 'known'
            ? ({ ...preview, maxOutputTokens: 32768 } as Model)
            : (preview as Model),
        ),
    });
    await backend.reconcile('openai', { toAdd: [oldPreview, custom] });
    expect(dependencies.models.reconcile).toHaveBeenCalledWith(
      'openai',
      {
        toAdd: [
          expect.objectContaining({ modelId: 'known', maxOutputTokens: 32768 }),
          expect.objectContaining({ modelId: 'custom', name: 'My model', maxOutputTokens: 4096 }),
        ],
        toRemove: [],
      },
      provider,
    );
    expect(oldPreview.maxOutputTokens).toBe(16384);
  });

  it('returns a pull preview and keeps persistence behind reconcile', async () => {
    const local = model('old', { presetModelId: 'old' });
    const remote = model('new');
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.models.list).mockResolvedValue([local]);
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValue({ models: [remote], isComplete: true });

    await expect(backend.pull('openai')).resolves.toEqual({
      preview: { added: [remote], missing: [local] },
      status: 'changes',
    });
    expect(dependencies.models.reconcile).not.toHaveBeenCalled();
  });

  it('keeps discovered additions and suppresses removals when the catalog is partial', async () => {
    const local = model('unverified', { presetModelId: 'unverified' });
    const remote = model('new');
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.models.list).mockResolvedValue([local]);
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValueOnce({ models: [remote], isComplete: false });
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValueOnce({ models: [], isComplete: false });

    await expect(backend.pull('openai')).resolves.toEqual({
      preview: { added: [remote], missing: [] },
      status: 'changes',
    });
    await expect(backend.pull('openai')).resolves.toEqual({ status: 'up-to-date' });
  });

  it('omits empty remote capabilities and preserves declared capabilities when saving', async () => {
    const unmatched = model('unmatched');
    const known = model('known', {
      capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
      presetModelId: 'known',
    });
    const { backend, dependencies } = createSubject();

    await backend.reconcile('openai', { toAdd: [unmatched, known] });

    expect(dependencies.models.reconcile).toHaveBeenCalledWith(
      'openai',
      {
        toAdd: [
          expect.objectContaining({ modelId: 'unmatched', capabilities: undefined }),
          expect.objectContaining({ modelId: 'known', capabilities: known.capabilities }),
        ],
        toRemove: [],
      },
      provider,
    );
  });

  it('reports a remote addition when the only local model is custom', async () => {
    const local = model('custom');
    const remote = model('remote');
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.models.list).mockResolvedValue([local]);
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValue({ models: [remote], isComplete: true });

    await expect(backend.pull('openai')).resolves.toEqual({
      preview: { added: [remote], missing: [] },
      status: 'changes',
    });
  });

  it.each([
    ['an older catalog', 'mimo-v2-6-pro', false],
    ['a corrected catalog', 'mimo-v2.6-pro', false],
    ['both saved identities', 'mimo-v2.6-pro', true],
  ] as const)('keeps a saved MiMo model matched with %s', async (_case, remoteId, hasNewCopy) => {
    const saved = model('mimo-v2-6-pro', {
      apiModelId: 'mimo-v2.6-pro',
      presetModelId: 'mimo-v2-6-pro',
      providerId: 'mimo',
    });
    const corrected = model('mimo-v2.6-pro', {
      apiModelId: 'mimo-v2.6-pro',
      presetModelId: 'mimo-v2-6-pro',
      providerId: 'mimo',
    });
    const remote = model(remoteId, {
      apiModelId: remoteId,
      presetModelId: 'mimo-v2-6-pro',
      providerId: 'mimo',
    });
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.providers.get).mockResolvedValue({ ...provider, id: 'mimo' });
    jest
      .mocked(dependencies.models.list)
      .mockResolvedValue(hasNewCopy ? [saved, corrected] : [saved]);
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValue({ models: [remote], isComplete: true });

    await expect(backend.pull('mimo')).resolves.toEqual({ status: 'up-to-date' });
    expect(dependencies.models.reconcile).not.toHaveBeenCalled();
  });

  it('keeps real additions and removals alongside a matched legacy MiMo model', async () => {
    const saved = model('mimo-v2-6-pro', {
      apiModelId: 'mimo-v2.6-pro',
      presetModelId: 'mimo-v2-6-pro',
      providerId: 'mimo',
    });
    const missing = model('retired', { presetModelId: 'retired', providerId: 'mimo' });
    const corrected = model('mimo-v2.6-pro', { providerId: 'mimo' });
    const added = model('new-model', { providerId: 'mimo' });
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.providers.get).mockResolvedValue({ ...provider, id: 'mimo' });
    jest.mocked(dependencies.models.list).mockResolvedValue([saved, missing]);
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValue({ models: [corrected, added], isComplete: true });

    await expect(backend.pull('mimo')).resolves.toEqual({
      status: 'changes',
      preview: { added: [added], missing: [missing] },
    });
    expect(dependencies.models.reconcile).not.toHaveBeenCalled();
  });

  it('keeps unsupported local and remote models out of the pull preview', async () => {
    const supported = model('supported');
    const unsupportedLocal = model('unsupported-local', { presetModelId: 'unsupported-local' });
    const unsupportedRemote = model('unsupported-remote');
    const { backend, dependencies } = createSubject({
      isSystemSupportedModel: jest.fn((_provider, candidate) => candidate.id === supported.id),
    });
    jest.mocked(dependencies.models.list).mockResolvedValue([supported, unsupportedLocal]);
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValue({ models: [supported, unsupportedRemote], isComplete: true });

    await expect(backend.pull('openai')).resolves.toEqual({
      status: 'up-to-date',
    });
  });

  it('returns an up-to-date result without an implicit enable result', async () => {
    const current = model('current');
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.models.list).mockResolvedValue([current]);
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValue({ models: [current], isComplete: true });

    await expect(backend.pull('openai')).resolves.toEqual({
      status: 'up-to-date',
    });
  });

  it('reports model health sequentially', async () => {
    const first = model('first');
    const second = model('second');
    const onResult = jest.fn();
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.models.get).mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    await expect(
      backend.checkHealth({
        modelIds: [first.id, second.id],
        onResult,
        providerId: 'openai',
      }),
    ).resolves.toEqual([
      { latency: 10, model: first, status: 'success' },
      { latency: 10, model: second, status: 'success' },
    ]);
    expect(onResult).toHaveBeenCalledTimes(2);
    expect(dependencies.checkChatModel).toHaveBeenNthCalledWith(
      2,
      second,
      expect.objectContaining({ timeoutMs: 15_000 }),
    );
  });

  it('continues after a failed health check', async () => {
    const first = model('first');
    const second = model('second');
    const onResult = jest.fn();
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.models.get).mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    jest
      .mocked(dependencies.checkChatModel)
      .mockResolvedValueOnce({ status: 'failed', reasonCode: 'auth' })
      .mockResolvedValueOnce({ status: 'success', latency: 18 });

    await expect(
      backend.checkHealth({
        modelIds: [first.id, second.id],
        onResult,
        providerId: 'openai',
      }),
    ).resolves.toEqual([
      { reasonCode: 'auth', model: first, status: 'failed' },
      { latency: 18, model: second, status: 'success' },
    ]);
    expect(onResult).toHaveBeenNthCalledWith(
      1,
      { reasonCode: 'auth', model: first, status: 'failed' },
      0,
    );
    expect(onResult).toHaveBeenCalledTimes(2);
  });

  it('keeps the same safe cause for single, incremental and final health results', async () => {
    const { backend, dependencies } = createSubject();
    const candidate = model('chat');
    jest.mocked(dependencies.checkChatModel).mockRejectedValue(
      new Error('private diagnostic', {
        cause: new ProviderAccountError('authorization', { statusCode: 403 }),
      }),
    );
    const single = await backend.checkChat({ modelId: candidate.id });
    const onResult = jest.fn();
    const batch = await backend.checkHealth({
      modelIds: [candidate.id],
      providerId: 'openai',
      onResult,
    });
    expect(single).toEqual({ status: 'failed', reasonCode: 'permission' });
    expect(batch).toEqual([{ ...single, model: candidate }]);
    expect(onResult.mock.calls[0]?.[0]).toBe(batch[0]);
  });

  it('requires sign-in after a rejected refresh grant in both discovery and a wrapped probe', async () => {
    const { backend, dependencies } = createSubject();
    const rejection = new ProviderAccountError('authorization', {
      detail: 'oauth_invalid_grant',
      statusCode: 400,
    });
    jest.mocked(dependencies.ai.listModels).mockRejectedValue(rejection);
    jest
      .mocked(dependencies.checkChatModel)
      .mockRejectedValue(new Error('Setup failed', { cause: rejection }));

    await expect(backend.pull('openai')).rejects.toMatchObject({ failure: { reasonCode: 'auth' } });
    await expect(backend.checkChat({ modelId: model('chat').id })).resolves.toEqual({
      status: 'failed',
      reasonCode: 'auth',
    });
  });

  it('does not report a local provider lookup failure as a rejected API key', async () => {
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.providers.get).mockRejectedValue({ statusCode: 401 });
    await expect(backend.checkChat({ modelId: model('chat').id })).resolves.toEqual({
      status: 'failed',
      reasonCode: 'internal',
    });
    expect(dependencies.checkChatModel).not.toHaveBeenCalled();
  });

  it('stops a health check when its external signal aborts', async () => {
    const first = model('first');
    const second = model('second');
    const controller = new AbortController();
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.models.get).mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    jest.mocked(dependencies.checkChatModel).mockImplementationOnce(async () => {
      controller.abort(new Error('cancelled'));
      return { status: 'success', latency: 12 };
    });

    await expect(
      backend.checkHealth({
        modelIds: [first.id, second.id],
        providerId: 'openai',
        signal: controller.signal,
      }),
    ).rejects.toThrow('cancelled');
    expect(dependencies.checkChatModel).toHaveBeenCalledTimes(1);
  });

  it('uses the same chat probe for settings and onboarding, preserving the selected key and timeout', async () => {
    const { backend, dependencies } = createSubject();
    const candidate = model('chat');
    const controller = new AbortController();
    await backend.checkHealth({
      apiKey: 'selected-key',
      modelIds: [candidate.id],
      providerId: 'openai',
      signal: controller.signal,
      timeoutMs: 321,
    });
    expect(dependencies.checkChatModel).toHaveBeenLastCalledWith(candidate, {
      apiKeyOverride: 'selected-key',
      signal: controller.signal,
      timeoutMs: 321,
    });
    await backend.checkChat({ modelId: candidate.id });
    expect(dependencies.checkChatModel).toHaveBeenLastCalledWith(candidate, { signal: undefined });
  });

  it('rejects a different provider before sending the selected credential', async () => {
    const { backend, dependencies } = createSubject();
    await expect(
      backend.checkHealth({
        apiKey: 'selected-key',
        modelIds: [model('chat').id],
        providerId: 'another-provider',
      }),
    ).rejects.toThrow('selected provider');
    expect(dependencies.checkChatModel).not.toHaveBeenCalled();
  });

  it('does not probe an unsupported chat model through another executor', async () => {
    const { backend, dependencies } = createSubject({
      isSystemSupportedModel: () => false,
    });
    await expect(
      backend.checkHealth({
        modelIds: [model('chat').id],
        providerId: 'openai',
      }),
    ).resolves.toEqual([{ model: model('chat'), reasonCode: 'model_not_found', status: 'failed' }]);
    expect(dependencies.checkChatModel).not.toHaveBeenCalled();
  });

  it('rejects a stalled pull with the stable contract error', async () => {
    const { backend } = createSubject({
      ai: {
        listModels: jest.fn(() => new Promise(() => {})),
      },
      pullTimeoutMs: 1,
    });

    await expect(backend.pull('openai')).rejects.toBeInstanceOf(ModelPullTimeoutError);
  });
  it('blocks a missing required API key before dispatching a model request', async () => {
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.providers.keys).mockResolvedValue([]);
    await expect(backend.pull('openai')).rejects.toEqual(new ProviderSetupError('missing-api-key'));
    expect(dependencies.ai.listModels).not.toHaveBeenCalled();
  });

  it.each([
    [{ statusCode: 401 }, 'auth'],
    [{ statusCode: 403 }, 'permission'],
    [
      {
        statusCode: 403,
        responseBody: '{"error":{"message":"Forbidden","metadata":{"quota_remaining":100}}}',
      },
      'permission',
    ],
    [{ statusCode: 408 }, 'timeout'],
    [{ statusCode: 504 }, 'timeout'],
    [{ statusCode: 500 }, 'provider_unavailable'],
    [{ statusCode: 503 }, 'provider_unavailable'],
    [{ statusCode: 429 }, 'rate_limit'],
    [{ statusCode: 429, responseBody: 'Channel capacity exceeded' }, 'provider_unavailable'],
    [{ statusCode: 429, code: 'CONCURRENCY_LIMITED' }, 'provider_unavailable'],
    [
      { statusCode: 429, code: 'RATE_LIMITED', data: { error: { code: 'insufficient_quota' } } },
      'quota',
    ],
    [
      {
        name: 'CloudGatewayRequestError',
        statusCode: 429,
        code: 'RATE_LIMITED',
        body: '{"error":{"code":"insufficient_quota","message":"private diagnostic"}}',
      },
      'quota',
    ],
    [
      {
        statusCode: 429,
        code: 'RATE_LIMITED',
        responseBody: 'Too many requests',
        cause: { data: { error: { code: 'insufficient_quota' } } },
      },
      'quota',
    ],
    [
      {
        statusCode: 429,
        code: 'RATE_LIMITED',
        responseBody: '{"error":{"code":"rate_limit_error"}}',
        cause: {
          code: 'ERR_BAD_RESPONSE',
          cause: { data: { error: { code: 'usage_limit_reached' } } },
        },
      },
      'quota',
    ],
    [{ statusCode: 200, cause: { name: 'AI_TypeValidationError' } }, 'parse'],
    [{ cause: new TypeError('Network request failed') }, 'network'],
    [{ cause: { code: 'ECONNRESET' } }, 'stream_interrupted'],
    [new AggregateError([new ProviderAccountError('network')]), 'network'],
    [{ cause: { status: 429, data: { error: { code: 'insufficient_quota' } } } }, 'quota'],
    [new ProviderAccountError('authorization', { statusCode: 403 }), 'permission'],
    [new ProviderAccountError('network', { detail: 'http_timeout' }), 'timeout'],
    [new ProviderAccountError('authorization'), 'auth'],
  ] as const)('returns only the safe catalog failure for %j', async (failure, reasonCode) => {
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.ai.listModels).mockRejectedValue(
      Object.assign(failure, {
        message: 'private diagnostic',
        requestHeaders: { Authorization: 'secret' },
      }),
    );
    const error = await backend.pull('openai').catch((error: unknown) => error);
    expect(error).toBeInstanceOf(ModelPullError);
    expect(error).toMatchObject({ failure: { reasonCode } });
    expect(JSON.stringify(error)).not.toMatch(/private|secret/);
  });

  it.each([404, 405, 501])(
    'retains the list endpoint recovery action for %s',
    async (statusCode) => {
      const { backend, dependencies } = createSubject();
      jest.mocked(dependencies.ai.listModels).mockRejectedValue({ statusCode });
      await expect(backend.pull('openai')).rejects.toMatchObject({
        failure: { reasonCode: 'provider_unavailable', catalogIssue: 'endpoint' },
      });
    },
  );

  it.each([500, 503, 504])(
    'retains the catalog server recovery hint for %s',
    async (statusCode) => {
      const { backend, dependencies } = createSubject();
      jest.mocked(dependencies.ai.listModels).mockRejectedValue({ statusCode });
      await expect(backend.pull('openai')).rejects.toMatchObject({
        failure: {
          reasonCode: statusCode === 504 ? 'timeout' : 'provider_unavailable',
          catalogIssue: 'server',
        },
      });
    },
  );

  it('does not classify a local read failure as a provider error', async () => {
    const { backend, dependencies } = createSubject();
    const error = Object.assign(new Error('storage failed'), { statusCode: 403 });
    jest.mocked(dependencies.models.list).mockRejectedValue(error);
    await expect(backend.pull('openai')).rejects.toBe(error);
  });

  it('stops safely on circular causes', async () => {
    const { backend, dependencies } = createSubject();
    const error: { cause?: unknown } = {};
    error.cause = error;
    jest.mocked(dependencies.ai.listModels).mockRejectedValue(error);
    await expect(backend.pull('openai')).rejects.toMatchObject({
      failure: { reasonCode: 'unknown' },
    });
  });

  it('does not publish a completed preview after cancellation', async () => {
    const controller = new AbortController();
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.ai.listModels).mockImplementation(async () => {
      controller.abort(new Error('cancelled'));
      return { models: [model('remote')], isComplete: true };
    });
    await expect(backend.pull('openai', controller.signal)).rejects.toThrow('cancelled');
  });
});

describe('createModelsModule registry enrichment and stale preset detection', () => {
  beforeEach(() => {
    installProviderRegistryTestSnapshot();
  });

  function pickDeepSeekPresets() {
    const registryModels = providerRegistryService.listProviderRegistryModels({
      presetProviderId: 'deepseek',
      providerId: 'deepseek',
    });
    const activePreset = registryModels.find(
      (candidate) =>
        Boolean(candidate.presetModelId) &&
        candidate.capabilities.length > 0 &&
        candidate.contextWindow != null,
    );
    const retiredPreset = registryModels.find(
      (candidate) => candidate.id !== activePreset?.id && Boolean(candidate.presetModelId),
    );
    if (!activePreset || !retiredPreset) {
      throw new Error('Expected at least two DeepSeek preset models in the registry test snapshot');
    }
    return { activePreset, retiredPreset };
  }

  it('flags a saved preset as missing when the live model list omits it and enriches returned models from the registry', async () => {
    const deepseekProvider = {
      ...provider,
      id: 'deepseek',
      presetProviderId: 'deepseek',
    } as Provider;
    const { activePreset, retiredPreset } = pickDeepSeekPresets();
    const activeWireId = activePreset.apiModelId ?? activePreset.modelId;

    const { backend, dependencies } = createSubject({
      materializeRemoteModels,
      providers: {
        auth: async () => null,
        get: jest.fn(async () => deepseekProvider),
        keys: jest.fn(async () => [{ id: 'key-1', isEnabled: true, key: 'configured' }]),
      },
    });
    jest.mocked(dependencies.models.list).mockResolvedValue([retiredPreset]);
    jest.mocked(dependencies.ai.listModels).mockResolvedValue({
      models: [{ apiModelId: activeWireId, id: createUniqueModelId('deepseek', activeWireId) }],
      isComplete: true,
    });

    const result = await backend.pull('deepseek');

    expect(result.status).toBe('changes');
    if (result.status !== 'changes') {
      throw new Error('Expected changes preview');
    }
    expect(result.preview.missing).toEqual([retiredPreset]);
    expect(result.preview.added).toHaveLength(1);
    expect(result.preview.added[0]).toMatchObject({
      capabilities: activePreset.capabilities,
      contextWindow: activePreset.contextWindow,
      modelId: activeWireId,
      name: activePreset.name,
      presetModelId: activePreset.presetModelId,
    });
  });

  it('pulls registry-only providers without requiring configured API keys', async () => {
    const registryProvider = {
      ...provider,
      id: 'aws-bedrock',
      modelListSource: 'registry' as const,
      presetProviderId: 'aws-bedrock',
    } as Provider;
    const registryModels = providerRegistryService.listProviderRegistryModels({
      presetProviderId: 'aws-bedrock',
      providerId: 'aws-bedrock',
    });
    expect(registryModels.length).toBeGreaterThan(1);
    const savedCurrent = registryModels[0];
    const savedRetired = model('legacy-bedrock-model', {
      presetModelId: 'legacy-bedrock-model',
      providerId: 'aws-bedrock',
    });

    const { backend, dependencies } = createSubject({
      materializeRemoteModels,
      providers: {
        auth: async () => null,
        get: jest.fn(async () => registryProvider),
        keys: jest.fn(async () => []),
      },
    });
    jest.mocked(dependencies.models.list).mockResolvedValue([savedCurrent, savedRetired]);
    jest
      .mocked(dependencies.ai.listModels)
      .mockResolvedValue({ models: registryModels, isComplete: true });

    const result = await backend.pull('aws-bedrock');

    expect(result.status).toBe('changes');
    if (result.status !== 'changes') {
      throw new Error('Expected changes preview');
    }
    expect(result.preview.missing).toEqual([savedRetired]);
    expect(result.preview.added.map((entry) => entry.id)).toEqual(
      registryModels.slice(1).map((entry) => entry.id),
    );
  });
});
