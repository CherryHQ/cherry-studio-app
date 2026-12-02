import { act, create } from 'react-test-renderer';

import { useWebSearchProviderCheck } from '../useWebSearchProviderCheck';

const mockCheckProvider = jest.fn(
  async (): Promise<{ error?: string; valid: boolean }> => ({ valid: true }),
);
const mockAlertShow = jest.fn();
const mockToastShow = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: { show: mockAlertShow } }),
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ checkProvider: mockCheckProvider }),
}));

describe('useWebSearchProviderCheck', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckProvider.mockResolvedValue({ valid: true });
  });

  test('checks the settings it is given and reports success', async () => {
    let startCheck: ReturnType<typeof useWebSearchProviderCheck>['startCheck'] | undefined;

    function Harness() {
      ({ startCheck } = useWebSearchProviderCheck('exa', 'searchKeywords'));
      return null;
    }

    let renderer: ReturnType<typeof create>;
    act(() => {
      renderer = create(<Harness />);
    });
    await act(async () => startCheck?.({ apiKeys: ['first-key'] }));

    expect(mockCheckProvider).toHaveBeenCalledWith({
      capability: 'searchKeywords',
      override: { apiKeys: ['first-key'] },
      providerId: 'exa',
    });
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'settings.websearch.provider.checkSuccess',
      variant: 'success',
    });
    act(() => renderer!.unmount());
  });

  test('ignores rapid synchronous double-taps and suppresses feedback after unmount', async () => {
    let settle!: (value: { error?: string; valid: boolean }) => void;
    let rejectPending!: (reason?: unknown) => void;
    mockCheckProvider
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settle = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectPending = reject;
          }),
      );

    let state!: ReturnType<typeof useWebSearchProviderCheck>;
    function Harness() {
      state = useWebSearchProviderCheck('exa', 'searchKeywords');
      return null;
    }

    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(<Harness />);
    });

    let firstCheck!: Promise<void>;
    let secondCheck!: Promise<void>;
    act(() => {
      firstCheck = state.startCheck({ apiKeys: ['first-key'] });
      secondCheck = state.startCheck({ apiKeys: ['first-key'] });
    });
    expect(state.isChecking).toBe(true);
    expect(mockCheckProvider).toHaveBeenCalledTimes(1);

    await act(async () => {
      settle({ valid: true });
      await Promise.all([firstCheck, secondCheck]);
    });
    expect(state.isChecking).toBe(false);

    let unmountCheck!: Promise<void>;
    act(() => {
      unmountCheck = state.startCheck({ apiKeys: ['second-key'] });
    });
    act(() => renderer.unmount());
    await act(async () => {
      rejectPending(new Error('late error'));
      await unmountCheck;
    });
    expect(mockAlertShow).not.toHaveBeenCalled();
  });
});
