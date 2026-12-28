import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createUniqueModelId, type Model } from '@/shared/data/types/model';
import type { ApiKeyEntry } from '@/shared/data/types/provider';

import { useProviderModelCheck } from '../useProviderModelCheck';

type ModelCheck = ReturnType<typeof useProviderModelCheck>;

const mockCheckHealth = jest.fn();
const mockAlertShow = jest.fn();
const mockToastShow = jest.fn();
const EMPTY_API_KEYS: readonly ApiKeyEntry[] = [];

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: { show: mockAlertShow } }),
  useToast: () => ({ toast: { show: mockToastShow } }),
}));

jest.mock('@/frontend/data', () => ({
  queryKeys: {
    providers: {
      detail: (providerId: string) => ['providers', providerId],
      list: () => ['providers'],
      page: () => ['providers', 'page'],
    },
  },
  useBackendModule: () => ({ checkHealth: mockCheckHealth }),
}));

const model: Model = {
  capabilities: [],
  id: createUniqueModelId('provider-1', 'model-1'),
  isDeprecated: false,
  isEnabled: true,
  isHidden: false,
  modelId: 'model-1',
  name: 'Model One',
  providerId: 'provider-1',
  supportsStreaming: true,
};
const otherModel: Model = {
  ...model,
  id: createUniqueModelId('provider-1', 'model-2'),
  modelId: 'model-2',
  name: 'Model Two',
};

describe('useProviderModelCheck', () => {
  let renderer: ReactTestRenderer | undefined;
  let modelCheck: ModelCheck | undefined;

  function Probe({
    apiKeys = EMPTY_API_KEYS,
    selectedApiKeyId,
    selectedModelId,
  }: {
    apiKeys?: readonly ApiKeyEntry[];
    selectedApiKeyId?: string;
    selectedModelId?: string;
  }) {
    modelCheck = useProviderModelCheck({
      apiKeys,
      models: [model, otherModel],
      providerId: 'provider-1',
      selectedApiKeyId,
      selectedModelId,
    });
    return null;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    act(() => {
      renderer = create(<Probe />);
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    modelCheck = undefined;
  });

  test.each([
    ['auth', 'onboarding.check.authentication'],
    ['permission', 'onboarding.check.permission'],
    ['quota', 'onboarding.check.quota'],
    ['provider_unavailable', 'chat.errorPart.reason.providerUnavailable'],
  ])('uses the safe %s message in a failed check alert', async (reasonCode, description) => {
    mockCheckHealth.mockResolvedValue([{ reasonCode, model, status: 'failed' }]);
    await act(async () => modelCheck?.startCheck());
    expect(mockAlertShow).toHaveBeenCalledWith({
      description,
      title: 'settings.provider.models.checkFailed',
    });
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  test('does not expose a thrown diagnostic in the alert or state', async () => {
    mockCheckHealth.mockRejectedValueOnce(new Error('private diagnostic'));
    await act(async () => modelCheck?.startCheck());
    expect(mockAlertShow).toHaveBeenCalledWith({
      description: 'onboarding.check.unknown',
      title: 'settings.provider.models.checkFailed',
    });
    expect(modelCheck?.modelStatus).toEqual({ model, status: 'failed', reasonCode: 'unknown' });
  });

  test('checks with the first enabled API key', async () => {
    mockCheckHealth.mockResolvedValue([{ latency: 120, model, status: 'success' }]);
    const apiKeys = [
      { id: 'disabled', isEnabled: false, key: 'sk-disabled' },
      { id: 'enabled', isEnabled: true, key: 'sk-enabled' },
    ];

    act(() => {
      renderer?.update(<Probe apiKeys={apiKeys} />);
    });
    await act(async () => modelCheck?.startCheck());

    expect(mockCheckHealth).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'sk-enabled' }));
  });

  test('stops reporting a result once another model is selected', async () => {
    mockCheckHealth.mockResolvedValue([{ latency: 120, model, status: 'success' }]);

    await act(async () => modelCheck?.startCheck());
    expect(modelCheck?.modelStatus).toMatchObject({ status: 'success' });

    // The picker updates the controlled selection, which makes the result for
    // the previous model stale.
    act(() => {
      renderer?.update(<Probe selectedModelId={otherModel.id} />);
    });

    expect(modelCheck?.selectedModel?.id).toBe(otherModel.id);
    expect(modelCheck?.modelStatus).toMatchObject({ status: 'pending' });
  });

  test('tests the selected key and clears the previous result when the selection changes', async () => {
    const apiKeys = [
      { id: 'a', isEnabled: true, key: 'sk-first', label: 'Work' },
      { id: 'b', isEnabled: true, key: 'sk-second', label: 'Personal' },
    ];
    mockCheckHealth.mockResolvedValue([{ latency: 120, model, status: 'success' }]);
    act(() => renderer?.update(<Probe apiKeys={apiKeys} selectedApiKeyId="b" />));
    await act(async () => modelCheck?.startCheck());
    expect(mockCheckHealth).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'sk-second' }));
    expect(modelCheck?.modelStatus?.status).toBe('success');

    act(() => renderer?.update(<Probe apiKeys={apiKeys} selectedApiKeyId="a" />));
    expect(modelCheck?.modelStatus?.status).toBe('pending');
  });

  test('falls back to an enabled key when the selected key is disabled or removed', () => {
    const apiKeys = [
      { id: 'a', isEnabled: true, key: 'sk-first' },
      { id: 'b', isEnabled: false, key: 'sk-second' },
    ];
    act(() => renderer?.update(<Probe apiKeys={apiKeys} selectedApiKeyId="b" />));
    expect(modelCheck?.selectedApiKey?.id).toBe('a');
    act(() => renderer?.update(<Probe apiKeys={apiKeys} selectedApiKeyId="removed" />));
    expect(modelCheck?.selectedApiKey?.id).toBe('a');
  });

  test('aborts a pending probe when the selected model changes', async () => {
    let finish!: (value: unknown) => void;
    mockCheckHealth.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    let pending!: Promise<void>;
    act(() => {
      pending = modelCheck!.startCheck();
    });
    const signal = mockCheckHealth.mock.calls[0][0].signal;
    act(() => renderer?.update(<Probe selectedModelId={otherModel.id} />));
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finish([{ model, status: 'failed', reasonCode: 'unknown' }]);
      await pending;
    });
    expect(modelCheck?.isChecking).toBe(false);
    expect(modelCheck?.modelStatus?.model.id).toBe(otherModel.id);
  });
  test('ignores rapid synchronous double-taps while a check is already running', async () => {
    let finish!: (value: unknown) => void;
    mockCheckHealth.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = modelCheck!.startCheck();
      second = modelCheck!.startCheck();
    });
    expect(modelCheck?.isChecking).toBe(true);
    expect(mockCheckHealth).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish([{ latency: 90, model, status: 'success' }]);
      await Promise.all([first, second]);
    });
    expect(modelCheck?.isChecking).toBe(false);
    expect(modelCheck?.modelStatus).toMatchObject({ status: 'success', latency: 90 });
  });
});
