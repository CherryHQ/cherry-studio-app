import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import * as asyncAction from '@/frontend/utils/asyncAction';
import { ModelPullTimeoutError } from '@/shared/contracts';
import { createUniqueModelId, type Model } from '@/shared/data/types/model';

import { useProviderModelPull, type ProviderModelPullLoadResult } from '../useProviderModelPull';

type ModelPull = ReturnType<typeof useProviderModelPull>;

const mockPull = jest.fn();
const mockReconcile = jest.fn();
const mockToastShow = jest.fn();

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(), refetchQueries: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));

jest.mock('@/frontend/data', () => ({
  queryKeys: {
    agents: { all: () => ['agents'] },
    models: { list: (query?: unknown) => ['models', query] },
    providers: {
      detail: (providerId: string) => ['providers', providerId],
      list: () => ['providers'],
      page: () => ['providers', 'page'],
    },
  },
  useBackendModule: () => ({ pull: mockPull, reconcile: mockReconcile }),
}));

const newModel: Model = {
  capabilities: [],
  id: createUniqueModelId('provider-1', 'gpt-4o'),
  isDeprecated: false,
  isEnabled: true,
  isHidden: false,
  modelId: 'gpt-4o',
  name: 'GPT-4o',
  providerId: 'provider-1',
  supportsStreaming: true,
};

describe('useProviderModelPull', () => {
  let renderer: ReactTestRenderer | undefined;
  let modelPull: ModelPull | undefined;

  function Probe({ providerId = 'provider-1' }: { providerId?: string }) {
    modelPull = useProviderModelPull({ providerId });
    return null;
  }

  function mount(providerId?: string) {
    act(() => {
      renderer = create(<Probe providerId={providerId} />);
    });

    return current();
  }

  function current() {
    if (!modelPull) {
      throw new Error('useProviderModelPull probe was not rendered.');
    }

    return modelPull;
  }

  async function load(): Promise<ProviderModelPullLoadResult> {
    let result: ProviderModelPullLoadResult | undefined;

    await act(async () => {
      result = await current().loadPullPreview();
    });

    if (!result) {
      throw new Error('loadPullPreview did not settle.');
    }

    return result;
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    modelPull = undefined;
  });

  it('hands back the preview when the provider has changes', async () => {
    mockPull.mockResolvedValue({ preview: { added: [newModel], missing: [] }, status: 'changes' });
    mount();

    expect(await load()).toBe('ready');
    expect(current().preview).toEqual({ added: [newModel], missing: [] });
  });

  it('reports an up-to-date provider without a preview', async () => {
    mockPull.mockResolvedValue({ status: 'up-to-date' });
    mount();

    expect(await load()).toBe('empty');
    expect(current().preview).toBeNull();
  });

  it('tells a timeout apart from any other failure', async () => {
    mockPull.mockRejectedValue(new ModelPullTimeoutError(30_000));
    mount();

    expect(await load()).toBe('timedOut');

    mockPull.mockRejectedValue(new Error('offline'));

    expect(await load()).toBe('failed');
  });

  it('fails without reaching the provider when there is no id', async () => {
    mount('');

    expect(await load()).toBe('failed');
    expect(mockPull).not.toHaveBeenCalled();
  });

  // The screen a pull runs on renders the outcome itself, so a dialog or a
  // toast from here would put the same sentence on screen twice.
  it('says nothing on its own for any outcome', async () => {
    mockPull.mockResolvedValue({ status: 'up-to-date' });
    mount();
    await load();

    mockPull.mockRejectedValue(new Error('offline'));
    await load();

    mockPull.mockRejectedValue(new ModelPullTimeoutError(30_000));
    await load();

    expect(mockToastShow).not.toHaveBeenCalled();
  });

  it('keeps the preview cleared when another pull starts as the first one releases the lock', async () => {
    mockPull
      .mockResolvedValueOnce({ preview: { added: [newModel], missing: [] }, status: 'changes' })
      .mockResolvedValueOnce({ status: 'up-to-date' });
    const createMachine = jest.spyOn(asyncAction, 'createAsyncActionMachine');
    mount();
    const machine = createMachine.mock.results[0]?.value;
    createMachine.mockRestore();
    if (!machine) throw new Error('The async action machine was not created.');

    let replacement: Promise<ProviderModelPullLoadResult> | undefined;
    const unsubscribe = machine.subscribe(() => {
      if (machine.getState().status !== 'idle') return;
      unsubscribe();
      replacement = current().loadPullPreview();
    });

    await act(async () => {
      expect(await current().loadPullPreview()).toBe('ready');
      expect(await replacement).toBe('empty');
    });
    expect(current().preview).toBeNull();
  });

  it('aborts an earlier pull when loadPullPreview is invoked again and applies the latest preview', async () => {
    let firstSignal!: AbortSignal;
    let resolveFirst!: (value: unknown) => void;
    let resolveSecond!: (value: unknown) => void;

    mockPull
      .mockImplementationOnce((_providerId, signal: AbortSignal) => {
        firstSignal = signal;
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    mount();

    let firstPromise!: Promise<ProviderModelPullLoadResult>;
    let secondPromise!: Promise<ProviderModelPullLoadResult>;
    act(() => {
      firstPromise = current().loadPullPreview();
    });
    expect(current().isPreviewLoading).toBe(true);

    act(() => {
      secondPromise = current().loadPullPreview();
    });
    expect(firstSignal.aborted).toBe(true);
    expect(current().isPreviewLoading).toBe(true);

    await act(async () => {
      resolveFirst({ preview: { added: [], missing: [] }, status: 'changes' });
      expect(await firstPromise).toBe('cancelled');
    });
    expect(current().isPreviewLoading).toBe(true);
    expect(current().preview).toBeNull();

    await act(async () => {
      resolveSecond({ preview: { added: [newModel], missing: [] }, status: 'changes' });
      expect(await secondPromise).toBe('ready');
    });
    expect(current().isPreviewLoading).toBe(false);
    expect(current().preview).toEqual({ added: [newModel], missing: [] });
  });
});
