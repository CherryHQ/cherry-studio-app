import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackendProvider, queryKeys } from '@/frontend/data';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import type { Backend } from '@/shared/contracts';
import type {
  ProviderAccountsModule,
  ProviderAccountStatus,
} from '@/shared/contracts/providerAccounts';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { ProviderDetailConfigPanel } from '../components/ProviderDetailConfigPanel';
import {
  ProviderDetailMoreSheet,
  hasProviderDetailMoreItems,
} from '../components/ProviderDetailMoreSheet';
import { useProviderAutoSync } from '../hooks/useProviderAutoSync';
import { useProviderDetailConfiguration } from '../hooks/useProviderDetailConfiguration';

jest.mock('@/frontend/data/providers/useProviderRegistryRefresh', () => ({
  useProviderRegistryRefresh: jest.fn(),
}));
const mockPatch = jest.fn();
const mockSaved = jest.fn();
const mockHaptic = jest.fn();
const mockReadClipboard = jest.fn();
const mockOpenAuth = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (key: string) => key }),
}));
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('expo-clipboard', () => ({
  getStringAsync: () => mockReadClipboard(),
  setStringAsync: jest.fn(),
}));
jest.mock('@cherrystudio/ui/haptics', () => ({ haptics: { success: () => mockHaptic() } }));
jest.mock('@cherrystudio/ui/motion-preferences', () => ({ useLiveReducedMotion: () => true }));
jest.mock('@cherrystudio/ui/utils', () => ({
  useCommittedCallback: jest.requireActual('@cherrystudio/ui/utils').useCommittedCallback,
  cn: (...classes: string[]) => classes.join(' '),
}));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  return {
    __esModule: true,
    default: { View: jest.requireActual('react-native').View },
    useAnimatedStyle: (getStyle: () => object) => getStyle(),
    Easing: jest.requireActual('react-native').Easing,
    ReduceMotion: { Never: 'never' },
    useSharedValue: (initial: unknown) => {
      const [shared] = useState(() => {
        let value = initial;
        return {
          get: () => value,
          set: (next: unknown) => {
            value = next;
          },
        };
      });
      return shared;
    },
  };
});
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (work: () => void) => work() }));
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/sortable', () =>
  jest.requireActual('@test/cherry-ui').forward('Sortable', 'useSortableScrollController'),
);
jest.mock('@test/cherry-ui/scroll-interaction', () =>
  jest.requireActual('@test/cherry-ui').forward('ScrollInteractionBoundary'),
);

jest.mock('@test/cherry-ui/disclosure-title', () => ({
  DisclosureTitle: () => null,
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  function host(name: string) {
    return ({
      children,
      footer,
      trailing,
      ...props
    }: {
      children?: ReactNode;
      footer?: ReactNode;
      trailing?: ReactNode;
    }) => createElement(name, props, children, footer, trailing);
  }
  return {
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    RecoveryNotice: ({ message }: { message: string }) =>
      jest.requireActual('react').createElement('Text', {}, message),

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet: host('Sheet'),
    Button: Object.assign(host('Button'), { Label: host('ButtonLabel') }),
    DisclosurePanel: jest.requireActual('@cherrystudio/ui/components').DisclosurePanel,
    Input: host('Input'),
    SheetContent: Object.assign(host('SheetContent'), { Fields: host('SheetFields') }),
    Section: Object.assign(host('Section'), {
      Fields: host('SectionFields'),
      Value: host('SectionValue'),
      Header: host('SectionHeader'),
      Item: host('SectionItem'),
    }),
    Spinner: host('Spinner'),
    Switch: host('KeySwitch'),
    TextField: Object.assign(host('TextField'), {
      Description: host('TextFieldDescription'),
      Error: host('TextFieldError'),
      Label: host('TextFieldLabel'),
    }),
    ScrollInteractionBoundary: ({ children }: { children: (handlers: object) => ReactNode }) =>
      children({}),
    Sortable: {
      Root: ({ children }: { children: (state: { isDragging: boolean }) => ReactNode }) =>
        createElement('SortableRoot', null, children({ isDragging: false })),
      Group: host('SortableGroup'),
      Item: host('SortableItem'),
      Exclusion: host('SortableExclusion'),
    },
    useSortableScrollController: () => ({ controller: {}, onScroll: jest.fn(), setRef: jest.fn() }),
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});
jest.mock('@/frontend/appShell/account', () =>
  jest.requireActual('@/frontend/appShell/account/useProviderAccount'),
);
jest.mock('@/frontend/data', () => ({
  ...jest.requireActual('@/frontend/data/BackendProvider'),
  ...jest.requireActual('@/frontend/data/queryKeys'),
}));
jest.mock('@/frontend/data/hooks/useDataApi', () => ({
  useMutation: () => ({ trigger: mockPatch }),
}));
jest.mock('@/frontend/components/ProviderConfiguration', () => ({
  useSavedProviderConfiguration: () => mockSaved(),
}));
jest.mock('@/frontend/components/Policy', () => ({
  withPolicy: (Component: unknown) => Component,
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openExternalUrl: jest.fn(),
  openAuthBrowserSession: () => mockOpenAuth(),
}));
jest.mock(
  '@/frontend/components/ProviderConfiguration/components/ProviderConnectionTestSection',
  () => ({
    ProviderConnectionTestSection: () =>
      jest.requireActual('react').createElement('ConnectionTest'),
  }),
);
jest.mock('@/frontend/components/ProviderConfiguration/components/ProviderIdentitySection', () => ({
  ProviderIdentitySection: () => jest.requireActual('react').createElement('ProviderIdentity'),
}));
jest.mock('../components/DeepseekSafetySetting', () => ({
  DeepseekSafetySetting: () => jest.requireActual('react').createElement('DeepseekSafety'),
}));

const provider: Provider = {
  apiFeatures: DEFAULT_API_FEATURES,
  apiKeys: [],
  authType: 'api-key',
  id: 'openai',
  isEnabled: false,
  name: 'OpenAI',
  presetProviderId: 'openai',
  settings: {},
};
const minimaxProvider: Provider = {
  ...provider,
  id: 'minimax',
  name: 'MiniMax',
  presetProviderId: 'minimax',
};
const disabledKey = { id: 'key-1', isEnabled: false, key: 'sk-test-disabled-key' };
const signedOut: ProviderAccountStatus = {
  balance: null,
  displayName: null,
  email: null,
  signedIn: false,
  updatedAt: null,
};

function configValue(
  overrides: Partial<ProviderConfigurationValue> = {},
): ProviderConfigurationValue {
  return {
    actions: {
      addApiKey: jest.fn().mockResolvedValue(true),
      removeApiKey: jest.fn(),
      rename: jest.fn(),
      reorderApiKeys: jest.fn(),
      setAvatar: jest.fn(),
      setBaseUrl: jest.fn(),
      setDefaultEndpoint: jest.fn(),
      setEndpointUrl: jest.fn(),
      setExtraHeaders: jest.fn().mockResolvedValue(true),
      setLogoKey: jest.fn(),
      updateApiKey: jest.fn().mockResolvedValue(true),
    },
    address: { kind: 'none' },
    apiKeys: [disabledKey],
    account: {
      capabilities: { apiKeys: true, balance: true, flow: 'interactive', signIn: true },
      onBusyChange: jest.fn(),
    },
    avatarUri: null,
    extraHeaders: {},
    isBusy: false,
    logoKey: null,
    models: [],
    name: provider.name,
    presetProviderId: provider.presetProviderId,
    provider,
    providerId: provider.id,
    ...overrides,
  };
}

describe('Provider detail credential and tool surfaces', () => {
  let renderer: ReactTestRenderer;
  let queryClient: QueryClient;
  let accountStatus: ProviderAccountStatus;
  let accounts: ProviderAccountsModule;

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    accountStatus = signedOut;
    accounts = {
      begin: jest.fn(),
      cancel: jest.fn(),
      getCapabilities: jest.fn(),
      getStatus: jest.fn(async () => accountStatus),
      logout: jest.fn(async () => {
        accountStatus = signedOut;
      }),
      receiveRedirect: jest.fn(),
      refresh: jest.fn(async () => accountStatus),
      signIn: jest.fn(async () => {
        accountStatus = { ...signedOut, signedIn: true, displayName: 'Provider user' };
      }),
    };
  });

  afterEach(() => {
    act(() => renderer.unmount());
    queryClient.clear();
  });

  const provisionProvider = jest.fn(async () => ({ status: 'unchanged' }));
  const importPreset: jest.MockedFunction<Backend['providers']['importPreset']> = jest.fn();
  function wrap(element: ReactNode) {
    const providers: Pick<Backend['providers'], 'accounts' | 'getPresetPreview' | 'importPreset'> =
      {
        accounts,
        getPresetPreview: () => provider,
        importPreset,
      };
    return (
      <QueryClientProvider client={queryClient}>
        <BackendProvider
          backend={
            { providers, models: {}, modelSetup: { provisionProvider } } as unknown as Backend
          }
        >
          {element}
        </BackendProvider>
      </QueryClientProvider>
    );
  }

  function mount(element: ReactNode) {
    act(() => {
      renderer = create(wrap(element));
    });
  }

  function findControl(type: string, testID: string) {
    return renderer.root.findAllByType(type as never).find((item) => item.props.testID === testID)!;
  }

  function renderPanel(
    overrides: Partial<React.ComponentProps<typeof ProviderDetailConfigPanel>> = {},
  ) {
    return (
      <ProviderDetailConfigPanel
        isConfigured={false}
        isOpen={false}
        isVirtualPreset={false}
        onClose={jest.fn()}
        onCredentialsCommitted={jest.fn()}
        onEnsurePresetImported={jest.fn().mockResolvedValue(provider)}
        value={configValue()}
        {...overrides}
      />
    );
  }

  test('offers a preset only for a missing provider and preserves keys installed during preview', async () => {
    let detail!: ReturnType<typeof useProviderDetailConfiguration>;
    function Preview() {
      detail = useProviderDetailConfiguration({ providerId: provider.id, presetId: provider.id });
      return null;
    }
    const lookupFailure = (error: Error) =>
      mockSaved.mockReturnValue({
        isError: true,
        providerQuery: { error, refetch: jest.fn() },
      });
    lookupFailure(new Error('read failed'));
    mount(<Preview />);
    expect(detail.isError).toBe(true);
    expect(detail.value).toBeUndefined();

    accounts.getCapabilities = jest.fn().mockReturnValue({ signIn: false });
    lookupFailure(DataApiErrorFactory.notFound('Provider', provider.id));
    act(() => renderer.update(wrap(<Preview />)));
    expect(detail.isVirtualPreset).toBe(true);
    importPreset.mockResolvedValueOnce({
      ...provider,
      apiKeys: [{ id: 'existing', isEnabled: true }],
    });
    await act(async () => {
      expect(
        await detail.value!.actions.addApiKey({ id: 'new', key: 'sk-new', isEnabled: true }),
      ).toBe(false);
    });
    expect(mockPatch).not.toHaveBeenCalled();
  });

  test('shows the account and full API-key switches, and waits for a successful key write', async () => {
    queryClient.setQueryData(queryKeys.providers.account(provider.id), signedOut);
    const value = configValue();
    const onCredentialsCommitted = jest.fn();
    let finishSaving!: (saved: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      finishSaving = resolve;
    });
    const updateApiKey = jest.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(true);
    value.actions.updateApiKey = updateApiKey;
    value.apiKeys = [disabledKey, { ...disabledKey, id: 'key-2', key: 'test-key-2' }];
    mount(renderPanel({ onCredentialsCommitted, value }));

    expect(findControl('SectionItem', 'provider-account-login')).toBeDefined();
    const firstKey = () => findControl('KeySwitch', 'provider-api-key-enabled-key-1');
    expect(firstKey().props.value).toBe(false);
    expect(findControl('KeySwitch', 'provider-api-key-enabled-key-2').props.value).toBe(false);

    act(() => firstKey().props.onValueChange(true));
    expect(updateApiKey).toHaveBeenCalledWith('key-1', { isEnabled: true });
    expect(onCredentialsCommitted).not.toHaveBeenCalled();
    await act(async () => finishSaving(false));
    expect(mockHaptic).not.toHaveBeenCalled();

    await act(async () => firstKey().props.onValueChange(true));
    expect(mockHaptic).toHaveBeenCalledTimes(1);
    expect(onCredentialsCommitted).toHaveBeenCalledTimes(1);
  });

  test('releases configured editors on close and reopens with the latest credentials', () => {
    const value = configValue({ account: undefined });
    const panel = (isOpen: boolean) => renderPanel({ isConfigured: true, isOpen, value });
    const key = () => findControl('KeySwitch', 'provider-api-key-enabled-key-1');
    mount(panel(true));
    expect(key().props.value).toBe(false);

    act(() => renderer.update(wrap(panel(false))));
    expect(key()).toBeUndefined();

    value.apiKeys = [{ ...disabledKey, isEnabled: true }];
    act(() => renderer.update(wrap(panel(true))));
    expect(key().props.value).toBe(true);
  });

  test('pastes and commits a first key in one tap', async () => {
    const token = 'sk-test-clipboard-key';
    mockReadClipboard.mockResolvedValue(token);
    const value = configValue({ account: undefined, apiKeys: [] });
    const onCredentialsCommitted = jest.fn();
    mount(renderPanel({ onCredentialsCommitted, value }));

    await act(async () =>
      findControl('Input', 'provider-detail-first-api-key-input').props.onFocus(),
    );
    await act(async () => findControl('Button', 'provider-detail-paste-api-key').props.onPress());

    expect(value.actions.addApiKey).toHaveBeenCalledWith(
      expect.objectContaining({ isEnabled: true, key: token }),
    );
    expect(onCredentialsCommitted).toHaveBeenCalledTimes(1);
    expect(mockHaptic).toHaveBeenCalledTimes(1);
  });

  test('imports a virtual preset before the same OAuth login and checks the resulting account', async () => {
    let finishImport!: (imported: typeof provider) => void;
    const importRequest = new Promise<typeof provider>((resolve) => {
      finishImport = resolve;
    });
    const onEnsurePresetImported = jest.fn().mockReturnValue(importRequest);
    const onCredentialsCommitted = jest.fn();
    const props = {
      onCredentialsCommitted,
      onEnsurePresetImported,
      value: configValue({ apiKeys: [] }),
    };
    mount(renderPanel({ ...props, isVirtualPreset: true }));
    expect(accounts.getStatus).not.toHaveBeenCalled();

    expect(onEnsurePresetImported).not.toHaveBeenCalled();
    act(() => findControl('SectionItem', 'provider-account-login').props.onPress());
    expect(onEnsurePresetImported).toHaveBeenCalledTimes(1);
    expect(accounts.signIn).not.toHaveBeenCalled();

    act(() => renderer.update(wrap(renderPanel({ ...props, value: undefined }))));
    await act(async () => finishImport(provider));

    expect(accounts.signIn).toHaveBeenCalledWith(provider.id, expect.any(Object));
    expect(onCredentialsCommitted).toHaveBeenCalledTimes(1);
    expect(mockHaptic).toHaveBeenCalledTimes(1);
  });

  test.each([false, true])(
    'keeps the initiating setup intent across a credentials refresh (already configured: %s)',
    async (isConfigured) => {
      const value = configValue();
      const onCredentialsCommitted = jest.fn();
      const login = Promise.withResolvers<void>();
      jest.mocked(accounts.signIn).mockReturnValueOnce(login.promise);
      queryClient.setQueryData(queryKeys.providers.account(provider.id), signedOut);
      mount(renderPanel({ value, onCredentialsCommitted, isConfigured, isOpen: isConfigured }));
      act(() => findControl('SectionItem', 'provider-account-login').props.onPress());
      expect(value.account!.onBusyChange).toHaveBeenCalledWith(true);

      accountStatus = { ...signedOut, signedIn: true };
      act(() =>
        renderer.update(
          wrap(
            renderPanel({
              value,
              onCredentialsCommitted,
              isConfigured: !isConfigured,
              isOpen: isConfigured,
            }),
          ),
        ),
      );
      expect(onCredentialsCommitted).not.toHaveBeenCalled();
      await act(async () => login.resolve());

      expect(onCredentialsCommitted).toHaveBeenCalledTimes(isConfigured ? 0 : 1);
      expect(value.account!.onBusyChange).toHaveBeenLastCalledWith(false);
      if (!isConfigured) expect(renderer.root.findAllByType('KeySwitch' as never)).toHaveLength(0);
    },
  );

  test('holds automatic setup through preset import and provisions once after browser confirmation', async () => {
    const capabilities = { signIn: true, apiKeys: true, balance: true };
    const refresh = Promise.withResolvers<ProviderAccountStatus>();
    jest.mocked(accounts.getCapabilities).mockReturnValue(capabilities);
    jest.mocked(accounts.begin).mockResolvedValue({
      attemptId: 'preset',
      authorizationUrl: 'https://example.com',
      redirectUrl: 'cherrystudio://oauth/callback',
    });
    mockOpenAuth.mockResolvedValue({
      type: 'success',
      url: 'cherrystudio://oauth/callback?code=code',
    });
    jest.mocked(accounts.receiveRedirect).mockResolvedValue(provider.id);
    jest.mocked(accounts.refresh).mockReturnValue(refresh.promise);
    importPreset.mockResolvedValueOnce(provider);
    let keysPublished = false;
    mockSaved.mockImplementation(function useSaved() {
      const [busy, onAccountBusyChange] = useState(false);
      return {
        onAccountBusyChange,
        providerQuery: {
          error: keysPublished ? null : DataApiErrorFactory.notFound('Provider', provider.id),
        },
        provider: keysPublished ? provider : undefined,
        value: keysPublished
          ? configValue({
              apiKeys: [{ ...disabledKey, isEnabled: true }],
              account: { capabilities, onBusyChange: onAccountBusyChange },
              isBusy: busy,
            })
          : undefined,
      };
    });
    function Preview() {
      const detail = useProviderDetailConfiguration({
        providerId: provider.id,
        presetId: provider.id,
      });
      const sync = useProviderAutoSync({
        autoEnable: true,
        currentModels: [],
        isModelsLoaded: keysPublished,
        isConfigured: detail.isConfigured && !detail.value?.isBusy,
        isVirtualPreset: detail.isVirtualPreset,
        provider: detail.provider,
        providerId: provider.id,
      });
      return renderPanel({
        isConfigured: detail.isConfigured,
        isVirtualPreset: detail.isVirtualPreset,
        onEnsurePresetImported: detail.ensurePresetImported,
        onCredentialsCommitted: sync.triggerPostConfigureSync,
        value: detail.value,
      });
    }
    mount(<Preview />);
    await act(async () => findControl('SectionItem', 'provider-account-login').props.onPress());
    expect(accounts.refresh).toHaveBeenCalledWith(provider.id);
    keysPublished = true;
    await act(async () => renderer.update(wrap(<Preview />)));
    const beforeConfirmation = provisionProvider.mock.calls.length;
    accountStatus = { ...signedOut, signedIn: true };
    await act(async () => refresh.resolve(accountStatus));
    expect(beforeConfirmation).toBe(0);
    expect(provisionProvider).toHaveBeenCalledTimes(1);
  });

  test.each([provider.id, null])(
    'provisions only a confirmed browser login after keys arrive first (redirect provider %s)',
    async (redirectProvider) => {
      const value = configValue({ apiKeys: [] });
      value.account!.capabilities = { signIn: true, apiKeys: true, balance: true };
      const onCredentialsCommitted = jest.fn();
      const refresh = Promise.withResolvers<ProviderAccountStatus>();
      jest.mocked(accounts.begin).mockResolvedValue({
        attemptId: 'login',
        authorizationUrl: 'https://example.com',
        redirectUrl: 'cherrystudio://oauth/callback',
      });
      mockOpenAuth.mockResolvedValue({
        type: 'success',
        url: 'cherrystudio://oauth/callback?code=code',
      });
      jest.mocked(accounts.receiveRedirect).mockResolvedValue(redirectProvider);
      jest.mocked(accounts.refresh).mockReturnValue(refresh.promise);
      queryClient.setQueryData(queryKeys.providers.account(provider.id), signedOut);
      mount(renderPanel({ value, onCredentialsCommitted }));
      await act(async () => findControl('SectionItem', 'provider-account-login').props.onPress());
      expect(accounts.refresh).toHaveBeenCalledWith(provider.id);
      const updated = { ...value, apiKeys: [{ ...disabledKey, isEnabled: true }] };
      act(() =>
        renderer.update(
          wrap(renderPanel({ value: updated, isConfigured: true, onCredentialsCommitted })),
        ),
      );
      expect(onCredentialsCommitted).not.toHaveBeenCalled();
      accountStatus = { ...signedOut, signedIn: true };
      await act(async () => refresh.resolve(accountStatus));
      expect(onCredentialsCommitted).toHaveBeenCalledTimes(redirectProvider ? 1 : 0);
    },
  );

  test('commits Vertex setup only after the service account is complete', async () => {
    const vertexProvider: Provider = {
      ...provider,
      authType: 'iam-gcp',
      id: 'vertexai',
      name: 'Vertex AI',
      presetProviderId: 'vertexai',
    };
    const saveVertex = jest.fn().mockResolvedValue(true);
    const onCredentialsCommitted = jest.fn();
    const value = configValue({
      account: undefined,
      apiKeys: null,
      provider: vertexProvider,
      providerId: vertexProvider.id,
      vertexAuth: {
        config: { type: 'iam-gcp', location: 'global', project: '' },
        save: saveVertex,
      },
    });
    mount(renderPanel({ onCredentialsCommitted, value }));

    act(() => findControl('SectionItem', 'provider-vertex-project').props.onPress());
    act(() => findControl('Input', 'provider-vertex-input').props.onChangeText('test-project'));
    await act(async () => findControl('Button', 'provider-vertex-save').props.onPress());

    expect(saveVertex).toHaveBeenCalledTimes(1);
    expect(onCredentialsCommitted).not.toHaveBeenCalled();

    act(() => findControl('SectionItem', 'provider-vertex-import').props.onPress());
    act(() =>
      findControl('Input', 'provider-vertex-input').props.onChangeText(
        JSON.stringify({
          type: 'service_account',
          project_id: 'test-project',
          client_email: 'test@example.com',
          private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
        }),
      ),
    );
    await act(async () => findControl('Button', 'provider-vertex-save').props.onPress());

    expect(saveVertex).toHaveBeenCalledTimes(2);
    expect(onCredentialsCommitted).toHaveBeenCalledTimes(1);
    expect(mockHaptic).toHaveBeenCalledTimes(1);
  });

  test('keeps the edited address after a failed save and closes on successful retry', async () => {
    const value = configValue({
      address: {
        kind: 'primary',
        endpoint: 'openai-chat-completions',
        baseUrl: 'https://example.com',
      },
    });
    value.actions.setBaseUrl = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    mount(
      <ProviderDetailMoreSheet
        isDeleting={false}
        isVirtualPreset={false}
        open
        value={value}
        onAddModelManually={jest.fn()}
        onClose={jest.fn()}
        onDelete={jest.fn()}
      />,
    );
    act(() => findControl('SectionItem', 'provider-base-url').props.onPress());
    const input = () => findControl('Input', 'provider-address-sheet-input');
    const sheet = () => findControl('Sheet', 'provider-address-sheet');
    const save = () => findControl('Button', 'provider-address-sheet-submit').props.onPress();
    act(() => input().props.onChangeText('https://edited.example.com'));
    await act(async () => {
      save();
      save();
    });
    expect(sheet().props.open).toBe(true);
    expect(input().props.value).toBe('https://edited.example.com');
    await act(async () => {
      save();
    });
    expect(sheet().props.open).toBe(false);
    expect(value.actions.setBaseUrl).toHaveBeenCalledTimes(2);
  });

  test('More keeps connection, address, DeepSeek safety, manual add, and delete outside credential editing', () => {
    const onClose = jest.fn();
    const onAddModelManually = jest.fn();
    const onDelete = jest.fn();
    queryClient.setQueryData(queryKeys.providers.account(provider.id), signedOut);
    const value = configValue({
      address: {
        kind: 'primary',
        endpoint: 'openai-chat-completions',
        baseUrl: 'https://example.com',
      },
      presetProviderId: 'deepseek',
      vertexAuth: {
        config: { type: 'iam-gcp', project: '', location: 'global' },
        save: jest.fn(),
      },
    });
    mount(
      <ProviderDetailMoreSheet
        isDeleting={false}
        isVirtualPreset={false}
        onAddModelManually={onAddModelManually}
        onClose={onClose}
        onDelete={onDelete}
        open
        value={value}
      />,
    );

    expect(renderer.root.findAllByType('ConnectionTest' as never)).toHaveLength(1);
    expect(findControl('SectionItem', 'provider-base-url')).toBeDefined();
    expect(renderer.root.findAllByType('DeepseekSafety' as never)).toHaveLength(1);
    expect(renderer.root.findAllByType('ProviderIdentity' as never)).toHaveLength(0);
    expect(renderer.root.findAllByType('SortableRoot' as never)).toHaveLength(0);
    expect(findControl('SectionItem', 'provider-account-login')).toBeUndefined();
    expect(findControl('SectionItem', 'provider-vertex-import')).toBeUndefined();
    expect(renderer.root.findAllByType('KeySwitch' as never)).toHaveLength(0);

    const add = findControl('SectionItem', 'provider-detail-more-add-model');
    expect(findControl('SectionItem', 'provider-header-add')).toBeDefined();
    const remove = findControl('SectionItem', 'provider-detail-more-delete-provider');
    expect(add.props.showChevron).toBe(false);
    expect(remove.props.showChevron).toBe(false);
    act(() => add.props.onPress());
    act(() => remove.props.onPress());
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onAddModelManually).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['an uninstalled preset', true],
    ['a saved provider after loading', false],
  ])('renders the first API key field at auto height for %s', (_name, isVirtualPreset) => {
    const value = configValue({
      account: undefined,
      apiKeys: [],
      provider: minimaxProvider,
      providerId: minimaxProvider.id,
      presetProviderId: minimaxProvider.presetProviderId,
    });
    if (isVirtualPreset) {
      mount(renderPanel({ isVirtualPreset, value }));
    } else {
      mount(renderPanel({ value: undefined }));
      act(() => renderer.update(wrap(renderPanel({ value }))));
    }

    expect(findControl('Input', 'provider-detail-first-api-key-input')).toBeDefined();
    expect(renderer.root.findAllByType('SortableRoot' as never)).toHaveLength(0);
    const panel = renderer.root
      .findAllByType(View)
      .find((node) => node.props.testID === 'provider-detail-config-panel');
    expect(panel?.props.style).toMatchObject({ height: 'auto' });
  });

  test('hides the More action when a virtual OAuth preset has no secondary tools to show', () => {
    const copilotProvider: Provider = {
      ...provider,
      authMethods: ['oauth'],
      id: 'copilot',
      name: 'GitHub Copilot',
      presetProviderId: 'copilot',
    };
    const virtualCopilot = configValue({
      address: { kind: 'none' },
      apiKeys: null,
      provider: copilotProvider,
      providerId: copilotProvider.id,
      presetProviderId: copilotProvider.presetProviderId,
    });
    const virtualMiniMax = configValue({
      address: {
        kind: 'primary',
        endpoint: 'openai-chat-completions',
        baseUrl: 'https://api.minimax.io/v1',
      },
      apiKeys: [],
      provider: minimaxProvider,
      providerId: minimaxProvider.id,
      presetProviderId: minimaxProvider.presetProviderId,
    });

    expect(hasProviderDetailMoreItems(virtualCopilot, true)).toBe(false);
    expect(hasProviderDetailMoreItems(virtualMiniMax, true)).toBe(true);
    expect(hasProviderDetailMoreItems(virtualCopilot, false)).toBe(true);
  });

  test('edits custom headers in More sheet, keeps draft on failure, and imports virtual preset when saving headers', async () => {
    const value = configValue({
      extraHeaders: { 'CommandCode-Session-Id': 'uuid-1' },
    });
    value.actions.setExtraHeaders = jest
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    mount(
      <ProviderDetailMoreSheet
        isDeleting={false}
        isVirtualPreset={false}
        open
        value={value}
        onAddModelManually={jest.fn()}
        onClose={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    act(() =>
      findControl('SectionItem', 'provider-header-row-CommandCode-Session-Id').props.onPress(),
    );
    act(() => findControl('Input', 'provider-header-value-input').props.onChangeText('uuid-2'));
    await act(async () => {
      findControl('Button', 'provider-header-submit').props.onPress();
    });
    expect(findControl('Sheet', 'provider-header-editor').props.open).toBe(true);
    expect(findControl('Input', 'provider-header-value-input').props.value).toBe('uuid-2');

    await act(async () => {
      findControl('Button', 'provider-header-submit').props.onPress();
    });
    expect(findControl('Sheet', 'provider-header-editor').props.open).toBe(false);
    expect(value.actions.setExtraHeaders).toHaveBeenLastCalledWith({
      'CommandCode-Session-Id': 'uuid-2',
    });

    // Virtual preset imports before patching providerSettings.extraHeaders
    mockSaved.mockReturnValue({
      continueHint: undefined,
      isError: false,
      isLoading: false,
      isSaving: false,
      onAccountBusyChange: jest.fn(),
      provider: undefined,
      providerQuery: {
        error: DataApiErrorFactory.notFound('Provider', minimaxProvider.id),
      },
      retry: jest.fn(),
      value: undefined,
    });
    importPreset.mockResolvedValueOnce(minimaxProvider);
    mockPatch.mockResolvedValueOnce(minimaxProvider);
    jest.mocked(accounts.getCapabilities).mockReturnValue({
      apiKeys: true,
      balance: false,
      enterpriseDomain: false,
      signIn: false,
    });

    let captured: ReturnType<typeof useProviderDetailConfiguration> | undefined;
    function Probe() {
      captured = useProviderDetailConfiguration({
        presetId: minimaxProvider.presetProviderId,
        providerId: minimaxProvider.id,
      });
      return null;
    }
    act(() => {
      renderer = create(
        <BackendProvider
          backend={
            {
              providers: {
                accounts,
                getPresetPreview: () => minimaxProvider,
                importPreset,
                provisionProvider,
              },
            } as unknown as Backend
          }
        >
          <QueryClientProvider client={queryClient}>
            <Probe />
          </QueryClientProvider>
        </BackendProvider>,
      );
    });

    await act(async () => {
      expect(
        await captured!.value!.actions.setExtraHeaders({
          'CommandCode-Session-Id': 'uuid-virtual',
        }),
      ).toBe(true);
    });
    expect(importPreset).toHaveBeenCalledWith(minimaxProvider.presetProviderId);
    expect(mockPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          providerSettings: { extraHeaders: { 'CommandCode-Session-Id': 'uuid-virtual' } },
        },
        params: { id: minimaxProvider.id },
      }),
    );
  });
});
