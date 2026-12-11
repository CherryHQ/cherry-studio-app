import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackendProvider } from '@/frontend/data';
import type { Backend } from '@/shared/contracts';
import type { Model } from '@/shared/data/types/model';
import {
  DEFAULT_API_FEATURES,
  DEFAULT_PROVIDER_SETTINGS,
  type Provider,
} from '@/shared/data/types/provider';

import { useProviderAutoSync } from '../useProviderAutoSync';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('@/frontend/data/providers/useProviderRegistryRefresh', () => ({
  useProviderRegistryRefresh: jest.fn(),
}));

const provider: Provider = {
  apiFeatures: DEFAULT_API_FEATURES,
  apiKeys: [{ id: 'k1', isEnabled: true }],
  authType: 'api-key',
  id: 'minimax',
  isEnabled: false,
  name: 'MiniMax',
  presetProviderId: 'minimax',
  settings: DEFAULT_PROVIDER_SETTINGS,
};

const remoteModel: Model = {
  capabilities: [],
  group: 'chat',
  id: 'minimax::MiniMax-Text-01',
  isDeprecated: false,
  isEnabled: true,
  isHidden: false,
  modelId: 'MiniMax-Text-01',
  name: 'MiniMax-Text-01',
  providerId: 'minimax',
  supportsStreaming: true,
};

describe('useProviderAutoSync', () => {
  let queryClient: QueryClient;
  let renderer: ReactTestRenderer;
  const mockPull = jest.fn();
  const mockReconcile = jest.fn();
  const mockEnable = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockPull.mockResolvedValue({
      preview: { added: [remoteModel], missing: [] },
      status: 'changes',
    });
    mockReconcile.mockResolvedValue({ added: [remoteModel], removedIds: [] });
    mockEnable.mockResolvedValue({ ...provider, isEnabled: true });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    queryClient.clear();
  });

  function Harness(props: Parameters<typeof useProviderAutoSync>[0]) {
    useProviderAutoSync(props);
    return null;
  }

  function wrap(node: ReactNode) {
    return (
      <QueryClientProvider client={queryClient}>
        <BackendProvider
          backend={
            {
              models: { pull: mockPull, reconcile: mockReconcile },
              providers: { enable: mockEnable },
            } as unknown as Backend
          }
        >
          {node}
        </BackendProvider>
      </QueryClientProvider>
    );
  }

  const configuredProps: Parameters<typeof useProviderAutoSync>[0] = {
    connectionKey: 'conn-1',
    currentModels: [],
    isConfigured: true,
    isModelsLoaded: true,
    isVirtualPreset: false,
    provider,
    providerId: 'minimax',
  };

  test('checks a configured disabled provider with an empty model list without provisioning', async () => {
    await act(async () => {
      renderer = create(wrap(<Harness {...configuredProps} />));
    });

    expect(mockPull).toHaveBeenCalledWith('minimax', expect.any(AbortSignal));
    expect(mockReconcile).not.toHaveBeenCalled();
    expect(mockEnable).not.toHaveBeenCalled();
  });

  test('starts fresh post-configuration provisioning even after a passive check', async () => {
    let triggerSync!: () => void;
    function ProvisioningHarness() {
      triggerSync = useProviderAutoSync(configuredProps).triggerPostConfigureSync;
      return null;
    }
    await act(async () => {
      renderer = create(wrap(<ProvisioningHarness />));
    });
    expect(mockReconcile).not.toHaveBeenCalled();

    await act(async () => triggerSync());

    expect(mockPull).toHaveBeenCalledTimes(2);
    expect(mockReconcile).toHaveBeenCalledWith('minimax', {
      toAdd: [remoteModel],
      toRemove: [],
    });
    expect(mockEnable).toHaveBeenCalledWith('minimax');
  });

  test('ignores a provisioning response that arrives after the activation intent is cleared', async () => {
    let finishPull!: (result: unknown) => void;
    mockPull.mockReturnValueOnce(
      new Promise((resolve) => {
        finishPull = resolve;
      }),
    );
    await act(async () => {
      renderer = create(wrap(<Harness {...configuredProps} autoEnable />));
    });

    await act(async () => {
      renderer.update(wrap(<Harness {...configuredProps} />));
    });
    expect(mockPull.mock.calls[0][1].aborted).toBe(true);
    await act(async () =>
      finishPull({
        preview: { added: [remoteModel], missing: [] },
        status: 'changes',
      }),
    );

    expect(mockReconcile).not.toHaveBeenCalled();
    expect(mockEnable).not.toHaveBeenCalled();
  });

  test('waits until isModelsLoaded is true before pulling and auto-provisioning initial models', async () => {
    const baseProps: Parameters<typeof useProviderAutoSync>[0] = {
      ...configuredProps,
      autoEnable: true,
      isModelsLoaded: false,
    };

    await act(async () => {
      renderer = create(wrap(<Harness {...baseProps} />));
    });

    expect(mockPull).not.toHaveBeenCalled();

    await act(async () => {
      renderer.update(wrap(<Harness {...baseProps} isModelsLoaded />));
    });

    expect(mockPull).toHaveBeenCalledWith('minimax', expect.any(AbortSignal));
    expect(mockReconcile).toHaveBeenCalledWith('minimax', {
      toAdd: [remoteModel],
      toRemove: [],
    });
    expect(mockEnable).toHaveBeenCalledWith('minimax');
  });
});
