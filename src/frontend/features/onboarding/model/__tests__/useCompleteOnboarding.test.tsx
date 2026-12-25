import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useCompleteOnboarding } from '../useCompleteOnboarding';

const mockComplete = jest.fn();
const mockShowToast = jest.fn();
const mockReplace = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockShowToast } }),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => (() => void) | void) =>
    jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
  useRouter: () => ({ replace: mockReplace }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ completeOnboarding: mockComplete }),
}));
const selection = { kind: 'manual', providerId: 'provider', modelId: 'chat' } as const;
describe('useCompleteOnboarding', () => {
  let renderer: ReactTestRenderer;
  let onboarding: ReturnType<typeof useCompleteOnboarding>;
  function Probe() {
    onboarding = useCompleteOnboarding();
    return null;
  }

  beforeEach(() => {
    jest.resetAllMocks();
    mockComplete.mockResolvedValue({ agentId: 'seed', modelId: 'provider::chat' });
    act(() => {
      renderer = create(<Probe />);
    });
  });
  afterEach(() => {
    act(() => renderer.unmount());
  });

  test('only navigates with the confirmed agent', async () => {
    await act(async () => {
      await onboarding.complete(selection);
    });
    expect(mockComplete).toHaveBeenCalledWith({
      selection,
      agentName: 'agent.default.name',
      signal: expect.any(AbortSignal),
    });
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/',
      params: { agentId: 'seed', sessionId: undefined },
    });
  });
  test('shows a save error without navigating if binding fails', async () => {
    mockComplete.mockRejectedValueOnce(new Error('storage'));
    await act(async () => {
      await onboarding.complete(selection);
    });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith({
      label: 'onboarding.saveFailed',
      variant: 'danger',
    });
  });
  test('ignores duplicate starts and aborts work when the screen leaves', async () => {
    let finish!: () => void;
    mockComplete.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    let pending!: Promise<boolean>;
    act(() => {
      pending = onboarding.complete(selection);
      void onboarding.complete(selection);
    });
    expect(mockComplete).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
    expect(mockComplete.mock.calls[0][0].signal.aborted).toBe(true);
    await act(async () => {
      finish();
      await pending;
    });
    expect(mockShowToast).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
