import { useState } from 'react';
import { act, create } from 'react-test-renderer';

import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  CloudModelSchema,
  type CloudState,
  parseCloudAutoModelPolicy,
} from '@/shared/contracts/cloud';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import { useModelPickerData } from '../useModelPickerData';

// The hook's value is a stable reference: consumers key their own memos on it
// (e.g. ModelSettingsScreen's `items`). These tests pin that contract, since a
// fresh object literal per render silently defeats every downstream memo.
//
// `mock`-prefixed names are the only out-of-scope variables jest.mock factories
// may reference (they're hoisted above the imports).
const mockEmptyList = Object.freeze([]);
const signedOut: CloudState = {
  phase: 'signed_out',
  account: null,
  plans: null,
  models: mockEmptyList,
  isRefreshing: false,
};
let mockCloudState = signedOut;
let mockModels: readonly Model[] = mockEmptyList;
let mockProviders: readonly Provider[] = mockEmptyList;
let mockEnterprise = false;
const cloudProvider = { id: CLOUD_PROVIDER_ID, name: 'CherryAI', isEnabled: true } as Provider;
jest.mock('@/shared/data/activeProfile', () => ({
  ...jest.requireActual('@/shared/data/activeProfile'),
  isEnterpriseProfile: () => mockEnterprise,
}));
jest.mock('@/frontend/hooks/useCloud', () => ({ useCloud: () => ({ state: mockCloudState }) }));
const mockModelQueries: unknown[] = [];
const mockModelOptions: unknown[] = [];
const mockProviderQueries: unknown[] = [];
const mockProviderOptions: unknown[] = [];
const mockLoadedQuery = { data: mockEmptyList };
const mockRefetch = jest.fn();
let mockProviderQueryError: Error | null = null;

jest.mock('@/frontend/hooks/chat', () => ({
  useModels: (query: unknown, options?: unknown) => {
    mockModelQueries.push(query);
    mockModelOptions.push(options);
    return {
      isLoading: false,
      models: mockModels,
      modelsQuery: mockLoadedQuery,
      refetch: mockRefetch,
    };
  },
  useProviders: (query: unknown, options?: unknown) => {
    mockProviderQueries.push(query);
    mockProviderOptions.push(options);
    return {
      isLoading: false,
      providers: mockProviders,
      providersQuery: { data: mockEmptyList, error: mockProviderQueryError ?? undefined },
      refetch: mockRefetch,
    };
  },
}));

describe('useModelPickerData', () => {
  beforeEach(() => {
    mockCloudState = signedOut;
    mockEnterprise = false;
    mockModels = mockEmptyList;
    mockProviders = mockEmptyList;
    mockModelQueries.length = 0;
    mockModelOptions.length = 0;
    mockProviderQueries.length = 0;
    mockProviderOptions.length = 0;
    mockProviderQueryError = null;
  });

  test('returns the same reference across re-renders', () => {
    const results = renderHookTwice(() => useModelPickerData({ purpose: 'textChat' }));

    expect(results[1]).toBe(results[0]);
  });

  test('keeps the grouped result stable across an unchanged search', () => {
    const results = renderHookTwice(() =>
      useModelPickerData({ purpose: 'textChat', searchText: '' }),
    );

    expect(results[1]?.groups).toBe(results[0]?.groups);
  });

  test('exposes only reference-stable fields', () => {
    const [result] = renderHookTwice(() => useModelPickerData({ purpose: 'textChat' }));

    // `queries` (react-query hands back a newly tracked proxy each render) can
    // never be stable, so the hook must not surface it.
    expect(result).not.toHaveProperty('queries');
  });

  test('limits the model query to one provider when requested', () => {
    renderHookTwice(() => useModelPickerData({ purpose: 'textChat', providerId: 'provider-1' }));

    expect(mockModelQueries).toContainEqual({
      enabled: true,
      isSystemSupported: true,
      providerId: 'provider-1',
    });
  });

  test('includes disabled providers only for an explicit provider connection test', () => {
    renderHookTwice(() =>
      useModelPickerData({ purpose: 'connectionTest', providerId: 'provider-1' }),
    );
    expect(mockProviderQueries.at(-1)).toEqual({});
    expect(mockModelQueries.at(-1)).toEqual({
      enabled: true,
      isSystemSupported: true,
      providerId: 'provider-1',
    });
    renderHookTwice(() => useModelPickerData({ purpose: 'connectionTest' }));
    expect(mockProviderQueries.at(-1)).toEqual({ enabled: true });
    renderHookTwice(() => useModelPickerData({ purpose: 'textChat', providerId: 'provider-1' }));
    expect(mockProviderQueries.at(-1)).toEqual({ enabled: true });
  });

  test('requests painting eligibility and credential issues for image selection', () => {
    renderHookTwice(() => useModelPickerData({ purpose: 'painting', providerId: 'vertexai' }));
    expect(mockModelQueries).toContainEqual({
      enabled: true,
      forPainting: true,
      providerId: 'vertexai',
    });
  });

  test.each([
    { phase: 'loading' },
    { phase: 'signed_out' },
    { phase: 'signed_out', guestCatalog: 'ready' },
  ] as const)('settles the painting catalog with only cloud chat models for %o', (state) => {
    mockProviders = [cloudProvider];
    mockCloudState = {
      ...signedOut,
      ...state,
      models: [
        CloudModelSchema.parse({
          id: 'guest-model',
          available_features: ['chat'],
          requires_login: false,
          requires_plan: false,
        }),
      ],
    };

    const [result] = renderHookTwice(() => useModelPickerData({ purpose: 'painting' }));

    expect(result?.modelItems).toEqual([]);
    expect(result?.hasLoadedCatalog).toBe(true);
    expect(result?.isLoading).toBe(false);
  });

  test.each([
    { phase: 'signed_out' },
    { phase: 'signed_out', guestCatalog: 'loading' },
    { phase: 'loading' },
  ] as const)('keeps the enabled cloud catalog pending for %o', (state) => {
    mockProviders = [cloudProvider];
    mockCloudState = { ...signedOut, ...state };

    const [result, rerendered] = renderHookTwice(() => useModelPickerData({ purpose: 'textChat' }));
    expect(result?.hasLoadedCatalog).toBe(false);
    expect(rerendered).toBe(result);
  });

  test('waits for the model query to catch up after the guest catalog is published', () => {
    mockProviders = [cloudProvider];
    mockCloudState = {
      ...signedOut,
      guestCatalog: 'ready',
      models: [
        CloudModelSchema.parse({
          id: 'guest-model',
          available_features: ['agent'],
          requires_login: false,
          requires_plan: false,
        }),
      ],
    };

    const [beforeRefetch, afterRefetch] = renderHookTwice(
      () => useModelPickerData({ purpose: 'chat' }),
      () => {
        mockModels = [
          {
            id: 'cloud-model',
            modelId: 'guest-model',
            providerId: CLOUD_PROVIDER_ID,
            name: 'Guest model',
            isEnabled: true,
            capabilities: [],
          } as unknown as Model,
        ];
      },
    );

    expect(beforeRefetch?.modelItems).toHaveLength(0);
    expect(beforeRefetch?.hasLoadedCatalog).toBe(false);
    expect(afterRefetch?.hasLoadedCatalog).toBe(true);
    expect(afterRefetch?.modelItems).toHaveLength(1);
  });

  test('drops a paid chat-only model from selectable results before its cached row is withdrawn', () => {
    const id = `${CLOUD_PROVIDER_ID}::paid`;
    mockProviders = [cloudProvider];
    mockModels = [
      {
        id,
        modelId: 'paid',
        providerId: CLOUD_PROVIDER_ID,
        name: 'Paid',
        isEnabled: true,
        isHidden: false,
        capabilities: [],
        supportsStreaming: true,
      } as Model,
    ];
    mockCloudState = {
      ...signedOut,
      phase: 'ready',
      account: {
        account: { id: 'me', status: 'active' },
        device: { id: 'phone' },
        measured_at: '2026-11-19T00:00:00Z',
        entitlements: [{ plan_id: 'plus', status: 'active', is_free: false, model_ids: ['paid'] }],
        quota_pools: [],
      },
      models: [CloudModelSchema.parse({ id: 'paid', available_features: ['chat'] })],
    };

    const [general] = renderHookTwice(() => useModelPickerData({ purpose: 'miniApp' }));
    expect(general?.getModelItem(id)).toBeUndefined();
    expect(general?.modelItems).toEqual([]);

    const [entitled, revoked] = renderHookTwice(
      () => useModelPickerData({ purpose: 'textChat' }),
      () => {
        mockCloudState = {
          ...mockCloudState,
          phase: 'signed_out',
          account: null,
          guestCatalog: 'ready',
        };
      },
    );
    expect(entitled?.modelItems).toMatchObject([{ modelId: id }]);
    expect(entitled?.getModelItem(id)?.modelId).toBe(id);
    expect(revoked?.hasLoadedCatalog).toBe(true);
    expect(revoked?.modelItems).toEqual([]);
    expect(revoked?.getModelItem(id)).toBeUndefined();
  });

  test.each([
    { phase: 'signed_out', guestCatalog: 'error' },
    { phase: 'error' },
    { phase: 'signed_out', guestCatalog: 'ready' },
  ] as const)('settles an empty enabled cloud catalog for %o', (state) => {
    mockProviders = [cloudProvider];
    mockCloudState = { ...signedOut, ...state };
    const [result] = renderHookTwice(() => useModelPickerData({ purpose: 'textChat' }));

    expect(result?.hasLoadedCatalog).toBe(true);
    expect(result?.modelItems).toHaveLength(0);
  });

  test.each(['disabled', 'other-provider', 'enterprise'])(
    'does not wait for cloud when %s',
    (scope) => {
      if (scope !== 'disabled') mockProviders = [cloudProvider];
      mockEnterprise = scope === 'enterprise';
      const [result] = renderHookTwice(() =>
        useModelPickerData({
          purpose: 'textChat',
          providerId: scope === 'other-provider' ? 'provider-1' : undefined,
        }),
      );
      expect(result?.hasLoadedCatalog).toBe(true);
    },
  );

  test('does not confirm an empty catalog when a model source failed to load', () => {
    mockProviderQueryError = new Error('Could not load the providers');
    const [result] = renderHookTwice(() => useModelPickerData({ purpose: 'textChat' }));

    expect(result?.modelItems).toHaveLength(0);
    expect(result?.hasLoadedCatalog).toBe(false);
    expect(result?.error).toBe(mockProviderQueryError);
  });

  test('disables underlying model and provider queries when enabled is false', () => {
    mockProviders = [cloudProvider];
    const [result] = renderHookTwice(() =>
      useModelPickerData({ enabled: false, purpose: 'textChat' }),
    );

    expect(mockModelOptions).toContainEqual({ enabled: false });
    expect(mockProviderOptions).toContainEqual({ enabled: false });
    expect(result?.groups).toHaveLength(0);
    expect(result?.modelItems).toHaveLength(0);
    expect(result?.hasLoadedCatalog).toBe(false);
    expect(result?.isLoading).toBe(false);
  });

  test('applies the naming restriction to both the list and selected model', () => {
    mockProviders = [{ ...cloudProvider, id: 'local', authMethods: ['external-cli'] }];
    mockModels = [
      {
        id: 'local::model',
        modelId: 'model',
        providerId: 'local',
        isEnabled: true,
        name: 'Model',
        capabilities: [],
        isDeprecated: false,
        supportsStreaming: true,
        isHidden: false,
      },
    ];
    const [chat] = renderHookTwice(() => useModelPickerData({ purpose: 'textChat' }));
    const [naming] = renderHookTwice(() => useModelPickerData({ purpose: 'naming' }));
    expect(chat?.getModelItem('local::model')).toBeDefined();
    expect(naming?.modelItems).toEqual([]);
    expect(naming?.getModelItem('local::model')).toBeUndefined();
  });

  test('pins Cherry Cloud Auto model first without policy description override and with isCloudFree badge', () => {
    const autoPolicy = parseCloudAutoModelPolicy({
      schema_version: 1,
      enabled: true,
      router_mode: 'policy',
      scope: 'plan',
      auto_model: {
        id: CLOUD_AUTO_MODEL_ID,
        display_name: '默认',
        description: 'Smart model selection',
        is_default: true,
        is_free: true,
        capabilities: ['function-call'],
        available_features: ['agent', 'chat'],
        context_window: 128_000,
        max_output_tokens: 8_192,
      },
      default_profile: 'agent',
      session_stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: false },
      fallback: { max_attempts: 2, retry_on_errors: ['timeout'], only_before_first_token: true },
      profiles: {
        agent: {
          candidates: [
            {
              model_id: 'cand-1',
              display_name: 'Candidate 1',
              endpoint_type: 'openai-chat-completions',
              health: 'healthy',
              is_free: true,
              capabilities: ['function-call'],
              context_window: 128_000,
              max_output_tokens: 8_192,
            },
          ],
          fallback_model_ids: [],
        },
      },
    });
    mockProviders = [cloudProvider];
    mockModels = [
      {
        id: `${CLOUD_PROVIDER_ID}::alpha`,
        modelId: 'alpha',
        providerId: CLOUD_PROVIDER_ID,
        name: 'Alpha',
        isEnabled: true,
        isHidden: false,
        supportsStreaming: true,
        capabilities: [],
      },
      {
        id: `${CLOUD_PROVIDER_ID}::${CLOUD_AUTO_MODEL_ID}`,
        modelId: CLOUD_AUTO_MODEL_ID,
        providerId: CLOUD_PROVIDER_ID,
        name: '默认',
        isEnabled: true,
        isHidden: false,
        supportsStreaming: true,
        capabilities: ['function-call'],
      },
    ] as unknown as Model[];
    mockCloudState = {
      ...signedOut,
      guestCatalog: 'ready',
      models: [
        CloudModelSchema.parse({
          id: 'alpha',
          display_name: 'Alpha',
          requires_login: false,
          requires_plan: false,
          is_free: false,
          available_features: ['chat'],
        }),
      ],
      autoPolicy,
    };

    const [result] = renderHookTwice(() => useModelPickerData({ purpose: 'textChat' }));
    const cloudGroup = result?.groups.find((group) => group.provider.id === CLOUD_PROVIDER_ID);
    expect(cloudGroup?.items.map((item) => item.model.modelId)).toEqual([
      CLOUD_AUTO_MODEL_ID,
      'alpha',
    ]);
    expect(cloudGroup?.items[0]).toMatchObject({
      isCloudFree: true,
    });
    expect(cloudGroup?.items[0]?.model.description).toBeUndefined();
    const [naming] = renderHookTwice(() => useModelPickerData({ purpose: 'naming' }));
    const autoId = `${CLOUD_PROVIDER_ID}::${CLOUD_AUTO_MODEL_ID}`;
    expect(naming?.getModelItem(autoId)?.modelId).toBe(autoId);
    expect(naming?.getModelItem(`${CLOUD_PROVIDER_ID}::alpha`)).toBeUndefined();
    const [miniApp] = renderHookTwice(() => useModelPickerData({ purpose: 'miniApp' }));
    expect(miniApp?.modelItems.map((item) => item.model.modelId)).not.toContain('alpha');
    expect(miniApp?.getModelItem(`${CLOUD_PROVIDER_ID}::alpha`)).toBeUndefined();
  });
});

type HookResult = ReturnType<typeof useModelPickerData>;

// Renders `hook` twice under the same component instance and returns both values.
function renderHookTwice(
  hook: () => HookResult,
  beforeRerender?: () => void,
): (HookResult | undefined)[] {
  const results: (HookResult | undefined)[] = [];
  let forceRender: (() => void) | undefined;

  function Probe() {
    const [, setTick] = useState(0);
    forceRender = () => setTick((tick) => tick + 1);
    results.push(hook());
    return null;
  }

  act(() => {
    create(<Probe />);
  });
  beforeRerender?.();
  act(() => {
    forceRender?.();
  });

  return results;
}
