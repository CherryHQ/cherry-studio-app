import type { ReactNode } from 'react';
import { act, create } from 'react-test-renderer';

import ProviderDetailSettingsScreen from '../ProviderDetailScreen';

const mockRefetch = jest.fn();
const mockRequestClose = jest.fn();
const mockOpenSetup = jest.fn();

jest.mock('expo-router', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Redirect: (props: object) => createElement('Redirect', props),
    useLocalSearchParams: () => ({ providerId: 'openai', providerName: 'OpenAI' }),
    useRouter: () => ({ push: jest.fn(), setParams: jest.fn() }),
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
      Error: (props: object) => createElement('ContentStateError', props),
    },
  };
});
jest.mock('@/frontend/appShell/header', () => {
  const { createElement } = jest.requireActual('react');
  return {
    RouteHeader: (props: object) => createElement('RouteHeader', props),
  };
});
jest.mock('@/frontend/components/InlineSearch', () => ({
  InlineSearch: () => null,
  useInlineSearch: () => ({ isFiltering: false, query: '', results: [], setQuery: jest.fn() }),
}));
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
  useQuery: () => ({ data: [], isError: false, isPending: false, refetch: jest.fn() }),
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
jest.mock('../../hooks/useProviderSetup', () => ({
  useProviderSetup: () => ({ isPreparing: false, openSetup: mockOpenSetup }),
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
    isConfigured: false,
    isLoadError: true,
    isSaving: false,
    isVirtualPreset: false,
    provider: undefined,
    providerQuery: { isError: true, refetch: mockRefetch },
    value: undefined,
  }),
}));
jest.mock('../hooks/useProviderAutoSync', () => ({
  useProviderAutoSync: () => ({
    authErrorKey: null,
    cleanupStaleModels: jest.fn(),
    hasAuthError: false,
    isCleaningStale: false,
    isSyncing: false,
    staleModels: [],
    triggerPostConfigureSync: jest.fn(),
  }),
}));
jest.mock('../components/CloudProviderDetail', () => ({ CloudProviderDetail: () => null }));
jest.mock('../components/ManagedProviderDetail', () => ({ ManagedProviderDetail: () => null }));
jest.mock('../components/ProviderDetailConfigPanel', () => ({
  ProviderDetailConfigPanel: () => null,
}));
jest.mock('../components/ProviderDetailHeaderTitle', () => ({
  ProviderDetailHeaderTitle: () => null,
}));
jest.mock('../components/ProviderDetailMoreSheet', () => ({
  ProviderDetailMoreSheet: () => null,
}));
jest.mock('../components/ProviderModelList', () => ({ ProviderModelList: () => null }));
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
