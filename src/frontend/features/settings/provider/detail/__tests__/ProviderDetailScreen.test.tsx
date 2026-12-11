import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ModelPullError } from '@/shared/contracts';
import { createUniqueModelId, type Model } from '@/shared/data/types/model';

import ProviderDetailSettingsScreen from '../ProviderDetailScreen';
import { buildVirtualPresetProvider } from '../utils/virtualPresetProvider';

const mockRefetch = jest.fn();
const mockRequestClose = jest.fn();
const mockPush = jest.fn();
const mockPull = jest.fn();
const mockReconcile = jest.fn();
const mockConfirm = jest.fn();
const mockSuccessHaptic = jest.fn();
const mockModelsModule = { enable: jest.fn(), pull: mockPull, reconcile: mockReconcile };
const mockQueryClient = { invalidateQueries: jest.fn(), refetchQueries: jest.fn() };
let mockHasLoadError = true;
let mockIsConfigured = false;
let mockIsSyncing = false;
let mockModels: Model[] = [];
let mockOpenSync: string | undefined;

const mockProvider = buildVirtualPresetProvider('openai');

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
      openSync: mockOpenSync,
      providerId: 'openai',
      providerName: 'OpenAI',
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
  return {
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
jest.mock('@cherrystudio/ui/motion', () => ({ duration: { fast: 120 } }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  FadeIn: { duration: () => ({ reduceMotion: () => ({}) }) },
  ReduceMotion: { System: 'system' },
}));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }));
jest.mock('@/frontend/data/BackendProvider', () => ({
  useBackendModule: () => mockModelsModule,
}));
jest.mock('@/frontend/appShell/header', () => {
  const { createElement } = jest.requireActual('react');
  return {
    RouteHeader: (props: object) => createElement('RouteHeader', props),
  };
});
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
  queryKeys: {
    models: { list: () => ['/models'] },
    providers: {
      catalog: () => ['providers', 'catalog'],
      detail: (id: string) => [`/providers/${id}`],
      list: () => ['/providers'],
      page: () => ['/providers/page'],
    },
  },
  useBackendModule: () => mockModelsModule,
  useQuery: () => ({ data: mockModels, isError: false, isPending: false, refetch: jest.fn() }),
}));
jest.mock('../../apiService', () => ({
  useProviderApiServiceSheetClose: () => ({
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
    isLoadError: mockHasLoadError,
    isSaving: false,
    isVirtualPreset: false,
    provider: mockProvider,
    providerQuery: { isError: mockHasLoadError, refetch: mockRefetch },
    value: undefined,
  }),
}));
jest.mock('../hooks/useProviderAutoSync', () => ({
  useProviderAutoSync: () => ({
    authErrorKey: null,
    cleanupStaleModels: jest.fn(),
    hasAuthError: false,
    isCleaningStale: false,
    isSyncing: mockIsSyncing,
    staleModels: [],
    triggerPostConfigureSync: jest.fn(),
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
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(<ProviderDetailSettingsScreen />);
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
    expect(header.props.onBack).toBe(mockRequestClose);

    act(() => renderer.unmount());
  });
});

describe('ProviderDetailScreen inline model synchronization', () => {
  let renderer: ReactTestRenderer;
  const header = () => renderer.root.findByType('RouteHeader' as never);
  const search = () => renderer.root.findByType('InlineSearch' as never);
  const models = () => renderer.root.findByType('ProviderModelList' as never);
  const preview = () => renderer.root.findByType('PullPreview' as never);
  const syncButton = () => renderer.root.findByType('Button' as never).props.onPress();

  beforeEach(() => {
    jest.clearAllMocks();
    mockHasLoadError = false;
    mockIsConfigured = true;
    mockIsSyncing = false;
    mockModels = [missingModel];
    mockOpenSync = undefined;
  });

  afterEach(() => {
    act(() => renderer.unmount());
  });

  function mount() {
    act(() => {
      renderer = create(<ProviderDetailSettingsScreen />);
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
    expect(header().props.titleElement.props.isSyncMode).toBe(true);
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
    expect(preview().props.externalSearchText).toBe('new');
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

  test('opens the dropdown on the same screen from an authentication failure', async () => {
    mockPull.mockRejectedValue(new ModelPullError('authentication'));
    mount();

    await act(async () => syncButton());
    const error = renderer.root.findByType('ContentStateError' as never);
    expect(error.props.title).toBe('settings.provider.models.syncRecovery.authentication');

    act(() => error.props.primaryAction.onPress());

    expect(renderer.root.findByType('ConfigPanel' as never).props).toMatchObject({
      inlineError: 'settings.provider.models.syncRecovery.authentication',
      isOpen: true,
    });
    expect(models().props.models).toEqual([missingModel]);
    expect(mockPush).not.toHaveBeenCalled();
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

  test('passes initial-sync loading state when configured with zero models and auto-syncing', () => {
    mockIsConfigured = true;
    mockIsSyncing = true;
    mockModels = [];
    mount();

    expect(models().props.isLoading).toBe(true);
    expect(models().props.loadingTitle).toBe('settings.provider.models.pulling');
  });

  test('enters inline sync immediately on mount when openSync is true', () => {
    mockOpenSync = 'true';
    mockPull.mockReturnValue(new Promise(() => {}));
    mount();

    expect(renderer.root.findAllByType('ProviderModelList' as never)).toHaveLength(0);
    expect(renderer.root.findByType('ContentStateLoading' as never).props.title).toBe(
      'settings.provider.models.pulling',
    );
    expect(header().props.titleElement.props.isSyncMode).toBe(true);
  });
});
