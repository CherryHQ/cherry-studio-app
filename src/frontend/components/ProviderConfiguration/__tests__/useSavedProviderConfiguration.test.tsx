import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createUniqueModelId, type Model } from '@/shared/data/types/model';
import type { ApiKeyEntry, Provider } from '@/shared/data/types/provider';

import { useSavedProviderConfiguration } from '../hooks/useSavedProviderConfiguration';

const mockProvider = {
  authType: 'api-key',
  defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
  endpointConfigs: {
    [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { baseUrl: 'https://example.com/anthropic' },
    [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://example.com/v1' },
  },
  id: 'custom',
  isEnabled: true,
  name: 'Custom',
  settings: {},
} as Provider;
const followingModel: Model = {
  capabilities: [],
  endpointTypes: [],
  id: createUniqueModelId('custom', 'model'),
  isDeprecated: false,
  isEnabled: true,
  isHidden: false,
  modelId: 'model',
  name: 'Model',
  providerId: 'custom',
  supportsStreaming: true,
};
let mockModels: Model[] = [];
let mockApiKeys: ApiKeyEntry[] = [];
const mockRefetchKeys = jest.fn();
let mockKeyReadFailed = false;
const mockSave = jest.fn();
const mockConfirm = jest.fn();
const mockAlert = jest.fn();
const mockToast = jest.fn();
const mockPersistAvatar = jest.fn();
const mockRemoveAvatar = jest.fn();
let mockCanSignIn = false;

jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: { confirm: mockConfirm, show: mockAlert } }),
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { count?: number }) =>
      values?.count == null ? key : `${key}:${values.count}`,
  }),
}));
jest.mock('@/frontend/data', () => ({
  queryKeys: jest.requireActual('@/frontend/data/queryKeys').queryKeys,
  useBackendModule: () => ({
    accounts: {
      getCapabilities: () => ({ apiKeys: false, balance: false, signIn: mockCanSignIn }),
    },
  }),
  useQuery: () => ({ data: mockModels, isError: false, isPending: false }),
}));
jest.mock('../editing/hooks/useProviderApiServiceQueries', () => ({
  useProviderApiServiceQueries: () => ({
    apiKeysQuery: {
      data: mockKeyReadFailed ? undefined : mockApiKeys,
      isError: mockKeyReadFailed,
      isPending: false,
      refetch: mockRefetchKeys,
    },
    authConfigQuery: { data: null, isError: false, isPending: false },
    providerQuery: { data: mockProvider, isError: false, isPending: false },
    saveProvider: mockSave,
  }),
}));
jest.mock('@/frontend/hooks/useProviderAvatar', () => ({
  useProviderAvatar: () => undefined,
  useProviderAvatarActions: () => ({ persist: mockPersistAvatar, remove: mockRemoveAvatar }),
}));

describe('saved provider configuration writes each change', () => {
  let queryClient: QueryClient;
  let renderer: ReactTestRenderer;
  let configuration: ReturnType<typeof useSavedProviderConfiguration>;
  function ConfigurationProbe() {
    configuration = useSavedProviderConfiguration('custom');
    return null;
  }
  function Probe() {
    return (
      <QueryClientProvider client={queryClient}>
        <ConfigurationProbe />
      </QueryClientProvider>
    );
  }
  const actions = () => {
    if (!configuration.value) throw new Error('configuration did not load');
    return configuration.value.actions;
  };
  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    jest.clearAllMocks();
    mockProvider.logoKey = null;
    mockModels = [followingModel];
    mockApiKeys = [{ id: 'key', isEnabled: true, key: 'sk-test' }];
    mockCanSignIn = false;
    mockKeyReadFailed = false;
    mockSave.mockResolvedValue(mockProvider);
    act(() => {
      renderer = create(<Probe />);
    });
  });
  afterEach(() => {
    act(() => renderer.unmount());
    queryClient.clear();
  });

  it.each([
    { name: 'an empty list', keys: [] },
    {
      name: 'saved keys',
      keys: [
        { id: 'a', key: 'sk-a', isEnabled: true },
        { id: 'b', key: 'sk-b', isEnabled: false, label: 'Backup' },
      ],
    },
  ])('blocks edits on read failure and appends to $name after retry', async ({ keys }) => {
    mockKeyReadFailed = true;
    act(() => renderer.update(<Probe />));
    expect(configuration.isError).toBe(true);
    expect(configuration.canContinue).toBe(false);
    expect(configuration.value).toBeUndefined();
    configuration.retry();
    expect(mockRefetchKeys).toHaveBeenCalledTimes(1);
    expect(mockSave).not.toHaveBeenCalled();

    mockKeyReadFailed = false;
    mockApiKeys = keys;
    act(() => renderer.update(<Probe />));
    const entry = { id: 'c', key: 'sk-c', isEnabled: true };
    await act(async () => {
      await actions().addApiKey(entry);
    });
    expect(mockSave).toHaveBeenCalledWith({ apiKeys: [...keys, entry] });
  });

  it('keeps the first key field mounted until the first write succeeds', async () => {
    mockApiKeys = [];
    act(() => renderer.update(<Probe />));
    let reject!: (error: Error) => void;
    mockSave.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    let pending!: Promise<boolean>;
    act(() => {
      pending = actions().addApiKey({ id: 'first', key: 'sk-first', isEnabled: true });
    });
    expect(configuration.value?.apiKeys).toEqual([]);
    await act(async () => {
      reject(new Error('write failed'));
      expect(await pending).toBe(false);
    });
    expect(configuration.value?.apiKeys).toEqual([]);
  });

  it.each(['cancel', 'fail', 'save'])(
    'waits for the endpoint decision and reports its write outcome (%s)',
    async (decision) => {
      const settled = jest.fn();
      const result = actions()
        .setDefaultEndpoint(ENDPOINT_TYPE.ANTHROPIC_MESSAGES, 'https://example.com/anthropic')
        .then(settled);
      await Promise.resolve();
      expect(settled).not.toHaveBeenCalled();
      const dialog = mockConfirm.mock.calls[0][0];
      expect(dialog.description).toBe(
        'settings.provider.apiService.defaultEndpointChangeMessage:1',
      );
      expect(mockSave).not.toHaveBeenCalled();
      if (decision === 'fail') mockSave.mockRejectedValueOnce(new Error('write failed'));
      await act(async () => {
        if (decision === 'cancel') dialog.onCancel();
        else dialog.onConfirm();
        await result;
      });
      expect(settled).toHaveBeenCalledWith(decision === 'save');
      if (decision === 'cancel') expect(mockSave).not.toHaveBeenCalled();
      else
        expect(mockSave).toHaveBeenCalledWith(
          expect.objectContaining({ defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES }),
        );
    },
  );

  it('makes the edited address default together, not the stored one', async () => {
    mockModels = [];
    act(() => renderer.update(<Probe />));
    await act(async () => {
      await actions().setDefaultEndpoint(
        ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
        'https://edited.example.com/anthropic',
      );
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave.mock.calls[0][0]).toEqual({
      defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      endpointConfigs: {
        [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { baseUrl: 'https://edited.example.com/anthropic' },
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://example.com/v1' },
      },
    });
  });

  it('refuses to clear an endpoint a model explicitly uses', async () => {
    mockModels = [{ ...followingModel, endpointTypes: [ENDPOINT_TYPE.ANTHROPIC_MESSAGES] }];
    act(() => renderer.update(<Probe />));
    let saved = true;
    await act(async () => {
      saved = await actions().setEndpointUrl(ENDPOINT_TYPE.ANTHROPIC_MESSAGES, '');
    });
    expect(saved).toBe(false);
    expect(mockAlert.mock.calls[0][0].description).toBe(
      'settings.provider.apiService.endpointInUseMessage:1',
    );
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('writes a rename on its own without touching the keys', async () => {
    await act(async () => {
      await actions().rename(' Renamed ');
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave.mock.calls[0][0]).toEqual({ name: 'Renamed' });
  });

  it('writes the whole key list, keeping identities and normalizing edited labels', async () => {
    mockApiKeys = [
      { id: 'a', isEnabled: true, key: 'sk-a', label: 'Primary' },
      { id: 'b', isEnabled: false, key: 'sk-b', label: 'Backup' },
    ];
    act(() => renderer.update(<Probe />));
    await act(async () => {
      await actions().updateApiKey('b', { isEnabled: true, label: ' Work ' });
    });
    expect(mockSave).toHaveBeenCalledWith({
      apiKeys: [
        { id: 'a', isEnabled: true, key: 'sk-a', label: 'Primary' },
        { id: 'b', isEnabled: true, key: 'sk-b', label: 'Work' },
      ],
    });
  });

  it('never writes a duplicate key', async () => {
    let added = true;
    await act(async () => {
      added = await actions().addApiKey({ id: 'copy', isEnabled: true, key: 'sk-test' });
    });
    expect(added).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('restores the saved order after a rejected reorder without losing key metadata', async () => {
    mockApiKeys = [
      { id: 'a', isEnabled: true, key: 'sk-a', label: 'Work' },
      { id: 'b', isEnabled: false, key: 'sk-b', label: 'Personal' },
    ];
    act(() => renderer.update(<Probe />));
    let rejectSave!: (error: Error) => void;
    mockSave.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectSave = reject;
        }),
    );
    let pending!: Promise<boolean>;
    await act(async () => {
      pending = actions().reorderApiKeys([mockApiKeys[1], mockApiKeys[0]]);
    });
    expect(configuration.value?.apiKeys?.map((entry) => entry.id)).toEqual(['b', 'a']);
    expect(configuration.value?.isBusy).toBe(true);
    expect(mockSave).toHaveBeenCalledWith({ apiKeys: [mockApiKeys[1], mockApiKeys[0]] });

    await act(async () => {
      rejectSave(new Error('write failed'));
      expect(await pending).toBe(false);
    });
    expect(configuration.value?.apiKeys).toEqual(mockApiKeys);
    expect(configuration.value?.isBusy).toBe(false);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });

  it('shows moves made during a write at once and writes only the latest order next', async () => {
    mockApiKeys = [
      { id: 'a', isEnabled: true, key: 'sk-a' },
      { id: 'b', isEnabled: true, key: 'sk-b' },
      { id: 'c', isEnabled: true, key: 'sk-c' },
    ];
    act(() => renderer.update(<Probe />));
    const resolveSaves: (() => void)[] = [];
    mockSave.mockImplementation(
      () => new Promise((resolve) => resolveSaves.push(() => resolve(mockProvider))),
    );
    const order = () => configuration.value?.apiKeys?.map((entry) => entry.id);
    const move = (ids: string[]) =>
      actions().reorderApiKeys(ids.map((id) => mockApiKeys.find((entry) => entry.id === id)!));
    const pending: Promise<boolean>[] = [];
    await act(async () => {
      pending.push(move(['b', 'a', 'c']));
    });
    await act(async () => {
      pending.push(move(['b', 'c', 'a']));
    });
    await act(async () => {
      pending.push(move(['c', 'b', 'a']));
    });
    expect(order()).toEqual(['c', 'b', 'a']);
    expect(mockSave).toHaveBeenCalledTimes(1);

    await act(async () => resolveSaves[0]());
    expect(order()).toEqual(['c', 'b', 'a']);
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave).toHaveBeenLastCalledWith({
      apiKeys: [mockApiKeys[2], mockApiKeys[1], mockApiKeys[0]],
    });

    await act(async () => resolveSaves[1]());
    await expect(Promise.all(pending)).resolves.toEqual([true, true, true]);
    expect(configuration.value?.isBusy).toBe(false);
  });

  it('reports a failed write and resolves false', async () => {
    mockSave.mockRejectedValue(new Error('write failed'));
    let saved = true;
    await act(async () => {
      saved = await actions().rename('Renamed');
    });
    expect(saved).toBe(false);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
    expect(configuration.value?.isBusy).toBe(false);
  });

  it('locks the fields during an account sign-in without holding the screen', () => {
    mockCanSignIn = true;
    act(() => renderer.update(<Probe />));
    expect(configuration.value?.account).not.toHaveProperty('onKeysChanged');
    act(() => configuration.value?.account?.onBusyChange(true));
    expect(configuration.value?.isBusy).toBe(true);
    expect(configuration.isSaving).toBe(false);
  });

  it('holds setup back until an enabled key exists, and says why', () => {
    mockApiKeys = [{ id: 'a', isEnabled: false, key: 'sk-a' }];
    act(() => renderer.update(<Probe />));
    expect(configuration.canContinue).toBe(false);
    expect(configuration.continueHint).toBe('settings.provider.setup.issues.disabled-api-keys');

    mockApiKeys = [{ id: 'a', isEnabled: true, key: 'sk-a' }];
    act(() => renderer.update(<Probe />));
    expect(configuration.canContinue).toBe(true);
    expect(configuration.continueHint).toBeUndefined();
  });

  it('persists a built-in logoKey and clears any uploaded avatar file', async () => {
    let saved = false;
    await act(async () => {
      saved = await actions().setLogoKey('icon:openai');
    });

    expect(saved).toBe(true);
    expect(mockSave).toHaveBeenCalledWith({ logoKey: 'icon:openai' });
    expect(mockRemoveAvatar).toHaveBeenCalledWith('custom');
  });

  it('clears an existing built-in logoKey when an uploaded avatar is saved', async () => {
    mockProvider.logoKey = 'icon:openai';
    act(() => renderer.update(<Probe />));

    let saved = false;
    await act(async () => {
      saved = await actions().setAvatar('file:///custom-avatar.png');
    });

    expect(saved).toBe(true);
    expect(mockPersistAvatar).toHaveBeenCalledWith('custom', 'file:///custom-avatar.png');
    expect(mockSave).toHaveBeenCalledWith({ logoKey: null });
  });

  it('serializes avatar updates so resetting while setLogoKey is in flight still persists null', async () => {
    const resolveSaves: (() => void)[] = [];
    mockSave.mockImplementation(
      () => new Promise((resolve) => resolveSaves.push(() => resolve(mockProvider))),
    );

    let firstPromise!: Promise<boolean>;
    let secondPromise!: Promise<boolean>;
    await act(async () => {
      firstPromise = actions().setLogoKey('icon:anthropic');
      secondPromise = actions().setLogoKey(null);
    });

    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenNthCalledWith(1, { logoKey: 'icon:anthropic' });

    await act(async () => resolveSaves[0]());
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave).toHaveBeenNthCalledWith(2, { logoKey: null });

    await act(async () => resolveSaves[1]());
    await expect(Promise.all([firstPromise, secondPromise])).resolves.toEqual([true, true]);
    expect(mockRemoveAvatar).toHaveBeenCalledWith('custom');

    mockSave.mockClear();
    mockRemoveAvatar.mockClear();
    await act(async () => {
      expect(await actions().setLogoKey(null)).toBe(true);
    });
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRemoveAvatar).toHaveBeenCalledWith('custom');
  });

  it('exposes extraHeaders, saves validated updates, updates connectionKey, and rejects invalid headers', async () => {
    const originalConnectionKey = configuration.value?.connectionKey;
    expect(configuration.value?.extraHeaders).toEqual({});

    let invalidSaved = true;
    await act(async () => {
      invalidSaved = await actions().setExtraHeaders({ 'Bad Name': 'value' });
    });
    expect(invalidSaved).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();

    let saved = false;
    await act(async () => {
      saved = await actions().setExtraHeaders({ ' CommandCode-Session-Id ': ' uuid-1 ' });
    });
    expect(saved).toBe(true);
    expect(mockSave).toHaveBeenCalledWith({
      providerSettings: { extraHeaders: { 'CommandCode-Session-Id': 'uuid-1' } },
    });

    mockProvider.settings = { extraHeaders: { 'CommandCode-Session-Id': 'uuid-1' } };
    act(() => renderer.update(<Probe />));
    expect(configuration.value?.extraHeaders).toEqual({ 'CommandCode-Session-Id': 'uuid-1' });
    expect(configuration.value?.connectionKey).not.toBe(originalConnectionKey);

    // Clearing last header sends empty extraHeaders object so backend deletes it
    mockSave.mockClear();
    await act(async () => {
      expect(await actions().setExtraHeaders({})).toBe(true);
    });
    expect(mockSave).toHaveBeenCalledWith({ providerSettings: { extraHeaders: {} } });

    // Save error shows danger toast and resolves false
    mockSave.mockRejectedValueOnce(new Error('write failed'));
    await act(async () => {
      expect(await actions().setExtraHeaders({ 'X-Retry': 'yes' })).toBe(false);
    });
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
    mockProvider.settings = {};
  });
});
