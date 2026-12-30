import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ModelPullError } from '@/shared/contracts/models';
import { createUniqueModelId, type Model } from '@/shared/data/types/model';
import { DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { ProviderDetailScreen as ProviderDetailSettingsScreen } from '..';

const mockRefetch = jest.fn();
const mockRequestClose = jest.fn();
const mockPush = jest.fn();
const mockPull = jest.fn();
const mockReconcile = jest.fn();
const mockConfirm = jest.fn();
const mockSuccessHaptic = jest.fn();
const mockModelsModule = { enable: jest.fn(), pull: mockPull, reconcile: mockReconcile };
let mockHasLoadError = true;
let mockIsConfigured = false;
let mockModels: Model[] = [];
let mockOpenSync: string | undefined;
let mockAutoEnable: string | undefined;
let mockReturnTo: string | undefined;

let mockProvider: Provider = {
  apiFeatures: DEFAULT_API_FEATURES,
  apiKeys: [],
  authType: 'api-key',
  id: 'openai',
  isEnabled: false,
  name: 'OpenAI',
  presetProviderId: 'openai',
  settings: {},
};

const addedModel: Model = {
  capabilities: [],
  id: createUniqueModelId('openai', 'new-model'),
  isDeprecated: false,
  isEnabled: false,
  isHidden: false,
  modelId: 'new-model',
  name: 'New Model',
  providerId: 'openai',
  supportsStreaming: true,
};

const missingModel: Model = {
  ...addedModel,
  id: createUniqueModelId('openai', 'old-model'),
  modelId: 'old-model',
  name: 'Old Model',
};

jest.mock('expo-router', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Redirect: (props: object) => createElement('Redirect', props),
    useLocalSearchParams: () => ({
      autoEnable: mockAutoEnable,
      openSync: mockOpenSync,
      providerId: 'openai',
      providerName: 'OpenAI',
      returnTo: mockReturnTo,
    }),
    usePreventRemove: jest.fn(),
    useRouter: () => ({ push: mockPush }),
  };
});
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/app-icons/icons/ellipsis', () => jest.requireActual('react-native').View);
jest.mock(
  '@cherrystudio/app-icons/icons/refresh-cw',
  () => jest.requireActual('react-native').View,
);
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    CompactList: { Pane: View, Filters: View, Actions: View },
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    Button: (props: object) => createElement('Button', props),
    ContentState: {
      Empty: (props: object) => createElement('ContentStateEmpty', props),
      Error: (props: object) => createElement('ContentStateError', props),
      Loading: (props: object) => createElement('ContentStateLoading', props),
    },
    useAlert: () => ({ alert: { confirm: mockConfirm } }),
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});
jest.mock('@cherrystudio/ui/haptics', () => ({ haptics: { success: () => mockSuccessHaptic() } }));
jest.mock('@cherrystudio/ui/motion', () => ({ fadeFastEnter: {} }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
}));
jest.mock('@/frontend/data/providers/useProviderRegistryRefresh', () => ({
  useProviderRegistryRefresh: jest.fn(),
}));
jest.mock('@/frontend/data/BackendProvider', () => ({
  useBackendModule: () => mockModelsModule,
}));
jest.mock('@/frontend/appShell/header', () => {
  const { createElement } = jest.requireActual('react');
  return {
    RouteHeader: (props: object) => createElement('RouteHeader', props),
  };
});
jest.mock('@/frontend/appShell/navigation', () =>
  jest.requireActual('@/frontend/appShell/navigation/providerSetupRoute'),
);
jest.mock('@/frontend/components/InlineSearch', () => {
  const { createElement, useState } = jest.requireActual('react');
  return {
    InlineSearch: (props: object) => createElement('InlineSearch', props),
    useInlineSearch: ({ items }: { items: Model[] }) => {
      const [query, setQuery] = useState('');
      return {
        isFiltering: Boolean(query),
        query,
        results: items.filter((model) => model.name.toLowerCase().includes(query.toLowerCase())),
        setQuery,
      };
    },
  };
});
jest.mock('@/frontend/components/ModelRegistry', () => ({
  ModelRegistryGate: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/frontend/components/Policy', () => ({
  withCapability: (_cap: string, Component: React.ComponentType<object>) => Component,
}));
jest.mock('@/frontend/components/Selection', () => ({
  SelectionToolbar: () => null,
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockModelsModule,
  useQuery: () => ({
    data: mockModels,
    isError: false,
    isPending: false,
    isSuccess: true,
    refetch: jest.fn(),
  }),
}));
jest.mock('@/frontend/components/ProviderConfiguration/editing', () => ({
  useProviderEditGuard: () => ({
    allowNavigation: jest.fn(),
    requestClose: mockRequestClose,
  }),
}));
jest.mock('../../hooks/useProviderDeletion', () => ({
  useProviderDeletion: () => ({ isDeleting: false, requestDelete: jest.fn() }),
}));
jest.mock('../../models/hooks/useProviderModelManagement', () => ({
  useProviderModelManagement: () => ({
    allSelected: false,
    finishSelection: jest.fn(),
    isDeleting: false,
    isSelecting: false,
    requestDelete: jest.fn(),
    selectableCount: 0,
    selectedIds: new Set(),
    toggleAll: jest.fn(),
  }),
}));
jest.mock('../hooks/useProviderDetailSettings', () => ({
  useProviderDetailSettings: () => ({ models: [], modelsQuery: { data: [] } }),
}));
jest.mock('../hooks/useProviderDetailConfiguration', () => ({
  useProviderDetailConfiguration: () => ({
    ensurePresetImported: jest.fn(),
    isConfigured: mockIsConfigured,
    isError: mockHasLoadError,
    isSaving: false,
    isVirtualPreset: false,
    provider: mockProvider,
    retry: mockRefetch,
    value: undefined,
  }),
}));
jest.mock('../components/CloudProviderDetail', () => ({ CloudProviderDetail: () => null }));
jest.mock('../components/ManagedProviderDetail', () => ({ ManagedProviderDetail: () => null }));
jest.mock('../components/ProviderDetailConfigPanel', () => ({
  ProviderDetailConfigPanel: (props: object) =>
    jest.requireActual('react').createElement('ConfigPanel', props),
}));
jest.mock('../components/ProviderDetailHeaderTitle', () => ({
  ProviderDetailHeaderTitle: () => null,
}));
jest.mock('../components/ProviderDetailMoreSheet', () => ({
  ProviderDetailMoreSheet: () => null,
  hasProviderDetailMoreItems: () => true,
}));
jest.mock('../components/ProviderModelList', () => ({
  ProviderModelList: (props: object) =>
    jest.requireActual('react').createElement('ProviderModelList', props),
}));
jest.mock('../modelAdd/components/ProviderModelPullPreviewContent', () => ({
  ProviderModelPullPreviewContent: (props: object) =>
    jest.requireActual('react').createElement('PullPreview', props),
}));
jest.mock('../components/ProviderStaleModelsBanner', () => ({
  ProviderStaleModelsBanner: () => null,
}));

describe('ProviderDetailScreen error recovery', () => {
  test('renders a recoverable ContentState.Error with Retry instead of redirecting when loading fails', () => {
    mockRefetch.mockClear();
    const queryClient = new QueryClient();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <ProviderDetailSettingsScreen />
        </QueryClientProvider>,
      );
    });

    expect(renderer.root.findAllByType('Redirect')).toHaveLength(0);
    const errorState = renderer.root.findByType('ContentStateError');
    expect(errorState.props.title).toBe('settings.provider.detail.loadFailed');
    expect(errorState.props.description).toBe('settings.provider.detail.loadFailedDescription');
    expect(errorState.props.primaryAction.children).toBe('common.retry');

    act(() => errorState.props.primaryAction.onPress());
    expect(mockRefetch).toHaveBeenCalledTimes(1);

    const header = renderer.root.findByType('RouteHeader');
    expect(header.props.title).toBe('OpenAI');
    act(() => header.props.onBack());
    expect(mockRequestClose).toHaveBeenCalledTimes(1);

    act(() => renderer.unmount());
    queryClient.clear();
  });
});

describe('ProviderDetailScreen inline model synchronization', () => {
  let renderer: ReactTestRenderer;
  let queryClient: QueryClient;
  const header = () => renderer.root.findByType('RouteHeader' as never);
  const search = () => renderer.root.findByType('InlineSearch' as never);
  const models = () => renderer.root.findByType('ProviderModelList' as never);
  const preview = () => renderer.root.findByType('PullPreview' as never);
  const syncButton = () => renderer.root.findByType('Button' as never).props.onPress();

  beforeEach(() => {
    jest.clearAllMocks();
    mockHasLoadError = false;
    mockIsConfigured = true;
    mockModels = [missingModel];
    mockOpenSync = undefined;
    mockAutoEnable = undefined;
    mockReturnTo = undefined;
    queryClient = new QueryClient();
    queryClient.setQueryData(['provider-detail-auto-sync', 'openai', ''], {
      staleModels: [],
      status: 'synced',
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    queryClient.clear();
  });

  function mount() {
    act(() => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <ProviderDetailSettingsScreen />
        </QueryClientProvider>,
      );
    });
  }

  test('swaps in place, retains one search bar, and cancels a pull when going back', () => {
    mockPull.mockReturnValue(new Promise(() => {}));
    mount();
    const originalSearch = search();
    act(() => search().props.onChangeText('old'));
    expect(models().props.visibleModels).toEqual([missingModel]);

    act(syncButton);

    expect(renderer.root.findAllByType('ProviderModelList' as never)).toHaveLength(0);
    expect(renderer.root.findByType('ContentStateLoading' as never).props.title).toBe(
      'settings.provider.models.pulling',
    );
    expect(search()).toBe(originalSearch);
    expect(search().props.value).toBe('');
    expect(mockPush).not.toHaveBeenCalled();

    act(() => search().props.onChangeText('new'));
    act(() => header().props.onBack());

    expect(mockPull.mock.calls[0][1].aborted).toBe(true);
    expect(mockRequestClose).not.toHaveBeenCalled();
    expect(search()).toBe(originalSearch);
    expect(search().props.value).toBe('');
    expect(models().props.models).toEqual([missingModel]);
  });

  test('confirms selected removals, applies, and returns to the refreshed model list', async () => {
    mockPull.mockResolvedValue({
      preview: { added: [addedModel], missing: [missingModel] },
      status: 'changes',
    });
    mockReconcile.mockImplementation(async () => {
      mockModels = [addedModel];
      return { added: [addedModel], removedIds: [missingModel.id] };
    });
    mount();

    await act(async () => models().props.onPullModels());
    act(() => search().props.onChangeText('new'));
    act(() => {
      preview().props.toggleModel(addedModel.id);
      preview().props.toggleModel(missingModel.id);
    });
    expect(header().props.rightActions[0].label).toBe('settings.provider.models.pullApplySelected');

    act(() => header().props.rightActions[0].onPress());
    expect(mockReconcile).not.toHaveBeenCalled();
    expect(mockConfirm.mock.calls[0][0].title).toBe('settings.provider.models.syncRemoveTitle');

    await act(async () => mockConfirm.mock.calls[0][0].onConfirm());

    expect(mockReconcile).toHaveBeenCalledWith('openai', {
      toAdd: [addedModel],
      toRemove: [missingModel.id],
    });
    expect(mockSuccessHaptic).toHaveBeenCalledTimes(1);
    expect(models().props.models).toEqual([addedModel]);
    expect(search().props.value).toBe('');
    expect(mockPush).not.toHaveBeenCalled();

    mockPull.mockReturnValue(new Promise(() => {}));
    act(syncButton);
    expect(renderer.root.findAllByType('PullPreview' as never)).toHaveLength(0);
    expect(header().props.rightActions).toEqual([]);
  });

  test.each([
    ['auth', 'settings.provider.models.syncRecovery.authentication'],
    ['permission', 'onboarding.model.error.permission'],
  ] as const)('keeps the %s reason when returning to configuration', async (reasonCode, title) => {
    mockPull.mockRejectedValue(new ModelPullError({ reasonCode }));
    mount();

    await act(async () => syncButton());
    const error = renderer.root.findByType('ContentStateError' as never);
    expect(error.props.title).toBe(title);

    act(() => error.props.primaryAction.onPress());

    expect(renderer.root.findByType('ConfigPanel' as never).props).toMatchObject({
      inlineError: title,
      isOpen: true,
    });
    expect(models().props.models).toEqual([missingModel]);
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('asks an account provider to sign in again instead of checking an API key', async () => {
    const original = mockProvider;
    mockProvider = { ...original, id: 'openai-oidc', presetProviderId: 'openai-oidc' };
    try {
      mockPull.mockRejectedValue(new ModelPullError({ reasonCode: 'auth' }));
      mount();
      await act(async () => syncButton());
      const error = renderer.root.findByType('ContentStateError' as never);
      const title = 'settings.provider.account.errors.authorization';
      expect(error.props.title).toBe(title);
      act(() => error.props.primaryAction.onPress());
      expect(renderer.root.findByType('ConfigPanel' as never).props.inlineError).toBe(title);
    } finally {
      mockProvider = original;
    }
  });

  test('directs an unconfigured provider to credentials without pulling models', () => {
    mockIsConfigured = false;
    mount();

    act(syncButton);

    expect(renderer.root.findByType('ConfigPanel' as never).props.isOpen).toBe(true);
    expect(models().props.models).toEqual([missingModel]);
    expect(mockPull).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('cancelling inline setup leaves a configured zero-model provider disabled', async () => {
    queryClient.clear();
    mockAutoEnable = 'true';
    mockOpenSync = 'true';
    mockModels = [];
    mockPull.mockReturnValueOnce(new Promise(() => {})).mockResolvedValue({
      preview: { added: [addedModel], missing: [] },
      status: 'changes',
    });
    mount();

    await act(async () => header().props.onBack());

    expect(mockPull.mock.calls[0][1].aborted).toBe(true);
    expect(mockPull).toHaveBeenCalledTimes(2);
    expect(mockReconcile).not.toHaveBeenCalled();
    expect(mockModelsModule.enable).not.toHaveBeenCalled();
  });

  test('carries activation and its return destination when switching to manual model add', async () => {
    mockAutoEnable = 'true';
    mockOpenSync = 'true';
    mockReturnTo = '/agents/new';
    mockModels = [];
    mockPull.mockResolvedValue({ status: 'up-to-date' });

    await act(async () => mount());
    const empty = renderer.root.findByType('ContentStateEmpty' as never);
    act(() => empty.props.primaryAction.onPress());

    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/settings/provider/[providerId]/model-add',
      params: {
        mode: 'manual',
        enableProvider: 'true',
        providerId: 'openai',
        providerName: 'OpenAI',
        returnTo: '/agents/new',
      },
    });
  });

  test('enters inline sync immediately on mount when openSync is true', () => {
    mockOpenSync = 'true';
    mockPull.mockReturnValue(new Promise(() => {}));
    mount();

    expect(renderer.root.findAllByType('ProviderModelList' as never)).toHaveLength(0);
    expect(renderer.root.findByType('ContentStateLoading' as never).props.title).toBe(
      'settings.provider.models.pulling',
    );
  });
});
