import { haptics } from '@cherrystudio/ui/haptics';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  VoiceError,
  type VoiceCallSnapshot,
  type VoiceCallStartOptions,
  type VoiceModule,
} from '@/shared/contracts/voice';

import { useVoiceCall } from '../useVoiceCall';

const idle: VoiceCallSnapshot = {
  phase: 'idle',
  mode: null,
  vendorId: null,
  muted: false,
  route: 'speaker',
  level: 0,
  liveUserTranscript: '',
  liveAssistantTranscript: '',
  turns: [],
  activeDelegation: null,
  errorCode: null,
};
const options: VoiceCallStartOptions = { mode: 's2s', vendorId: 'openai' };
let mockSnapshot = idle;
const mockListeners = new Set<() => void>();
const mockVoice = {
  getCallSnapshot: () => mockSnapshot,
  subscribeCall: (listener: () => void) => {
    mockListeners.add(listener);
    return () => mockListeners.delete(listener);
  },
  startCall: jest.fn<ReturnType<VoiceModule['startCall']>, Parameters<VoiceModule['startCall']>>(),
  stopCall: jest.fn(),
  setCallMuted: jest.fn(),
  setCallRoute: jest.fn(),
  interruptCall: jest.fn(),
  sendCallText: jest.fn(),
};
const mockConfirm = jest.fn<void, [{ onConfirm: () => Promise<void> }]>();
const mockToast = jest.fn();
const mockOpenSystemSettings = jest.fn();
const mockNeedsConfiguration = jest.fn();

jest.mock('@/frontend/data', () => ({
  useBackendModule: (key: string) =>
    key === 'voice' ? mockVoice : { openSystemSettings: mockOpenSystemSettings },
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: { confirm: mockConfirm } }),
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('@cherrystudio/ui/haptics', () => ({ haptics: { light: jest.fn() } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-reanimated', () => ({
  useSharedValue: (initial: number) => {
    const { useState } = jest.requireActual<typeof import('react')>('react');
    const [shared] = useState(() => {
      let current = initial;
      return {
        get: () => current,
        set: (value: number) => {
          current = value;
        },
      };
    });
    return shared;
  },
}));

function publish(patch: Partial<VoiceCallSnapshot>) {
  mockSnapshot = { ...mockSnapshot, ...patch };
  mockListeners.forEach((listener) => listener());
}

describe('useVoiceCall', () => {
  let renderer: ReactTestRenderer | undefined;
  let call: ReturnType<typeof useVoiceCall>;

  function Probe() {
    call = useVoiceCall({ onNeedsConfiguration: mockNeedsConfiguration });
    return null;
  }

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers();
    mockSnapshot = idle;
    mockVoice.startCall.mockImplementation(async () => {
      publish({ phase: 'connecting', mode: 's2s', vendorId: 'openai' });
    });
    mockVoice.stopCall.mockImplementation(async () => publish({ phase: 'closed', level: 0 }));
    mockOpenSystemSettings.mockResolvedValue(undefined);
    act(() => {
      renderer = create(createElement(Probe));
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('observes call snapshots and shares the microphone level with the orb', () => {
    const level = call.level;
    const delegation = { callId: 'lookup', task: 'Check my calendar' };
    act(() =>
      publish({
        phase: 'thinking',
        liveUserTranscript: 'Am I free?',
        activeDelegation: delegation,
        level: 0.6,
      }),
    );
    expect(call.snapshot).toBe(mockSnapshot);
    expect(call.snapshot.activeDelegation).toEqual(delegation);
    expect(call.level).toBe(level);
    expect(level.get()).toBe(0.6);
    act(() => publish({ level: 0 }));
    expect(level.get()).toBe(0);
  });

  test('ticks only during active phases, persists through phase changes, and resets on a new call', async () => {
    await act(async () => {
      await expect(call.start(options)).resolves.toBe(true);
    });
    expect(mockVoice.startCall).toHaveBeenCalledWith(options);
    act(() => jest.advanceTimersByTime(3000));
    expect(call.elapsedSeconds).toBe(0);

    act(() => publish({ phase: 'listening' }));
    act(() => jest.advanceTimersByTime(1500));
    act(() => publish({ phase: 'speaking' }));
    act(() => jest.advanceTimersByTime(500));
    expect(call.elapsedSeconds).toBe(2);

    act(() => publish({ phase: 'connecting' }));
    act(() => jest.advanceTimersByTime(4000));
    expect(call.elapsedSeconds).toBe(2);
    act(() => publish({ phase: 'interrupted' }));
    act(() => jest.advanceTimersByTime(1000));
    expect(call.elapsedSeconds).toBe(3);

    await act(async () => call.stop());
    act(() => jest.advanceTimersByTime(1000));
    expect(call.elapsedSeconds).toBe(3);
    await act(async () => {
      await call.start(options);
    });
    expect(call.elapsedSeconds).toBe(0);
  });

  test('releases a live call and removes its timer and subscription on unmount', async () => {
    const setInterval = jest.spyOn(globalThis, 'setInterval');
    const clearInterval = jest.spyOn(globalThis, 'clearInterval');
    await act(async () => {
      await call.start(options);
    });
    act(() => publish({ phase: 'listening' }));
    expect(setInterval).toHaveBeenCalledTimes(1);
    act(() => renderer?.unmount());
    renderer = undefined;
    expect(mockVoice.stopCall).toHaveBeenCalledTimes(1);
    expect(mockListeners.size).toBe(0);
    expect(clearInterval).toHaveBeenCalledWith(setInterval.mock.results[0]?.value);
    expect(haptics.light).not.toHaveBeenCalled();
  });

  test('dismissal during connection suppresses a late startup error', async () => {
    const connection = Promise.withResolvers<void>();
    mockVoice.startCall.mockImplementationOnce(() => {
      publish({ phase: 'connecting' });
      return connection.promise;
    });
    let started!: Promise<boolean>;
    act(() => {
      started = call.start(options);
    });
    act(() => renderer?.unmount());
    renderer = undefined;

    connection.reject(new VoiceError('service-not-configured', 'late failure'));
    await expect(started).resolves.toBe(false);
    expect(mockVoice.stopCall).toHaveBeenCalledTimes(1);
    expect(mockNeedsConfiguration).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  test('routes missing service configuration to the settings callback and a localized toast', async () => {
    mockVoice.startCall.mockRejectedValueOnce(
      new VoiceError('service-not-configured', 'diagnostics'),
    );
    await act(async () => {
      await expect(call.start(options)).resolves.toBe(false);
    });
    expect(mockNeedsConfiguration).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith({
      label: 'voice.error.serviceNotConfigured',
      variant: 'danger',
    });
  });

  test('opens system settings only after the user confirms blocked microphone access', async () => {
    mockVoice.startCall.mockRejectedValueOnce(new VoiceError('permission-blocked', 'diagnostics'));
    await act(async () => {
      await expect(call.start(options)).resolves.toBe(false);
    });
    expect(mockConfirm).toHaveBeenCalledWith({
      title: 'settings.permissions.accessRequired',
      description: 'voice.error.permissionDenied',
      confirmLabel: 'settings.permissions.openSystemSettings',
      onConfirm: expect.any(Function),
    });
    expect(mockOpenSystemSettings).not.toHaveBeenCalled();
    await mockConfirm.mock.calls[0]?.[0].onConfirm();
    expect(mockOpenSystemSettings).toHaveBeenCalledTimes(1);
    expect(mockNeedsConfiguration).not.toHaveBeenCalled();
  });

  test('localizes other startup failures without showing diagnostics', async () => {
    mockVoice.startCall.mockRejectedValueOnce(new Error('diagnostics'));
    await act(async () => {
      await expect(call.start(options)).resolves.toBe(false);
    });
    expect(mockToast).toHaveBeenCalledWith({ label: 'voice.error.failed', variant: 'danger' });
  });

  test('toggles the confirmed mute state and reports a rejected route change', async () => {
    await act(async () => call.toggleMute());
    expect(mockVoice.setCallMuted).toHaveBeenLastCalledWith(true);
    act(() => publish({ muted: true }));
    await act(async () => call.toggleMute());
    expect(mockVoice.setCallMuted).toHaveBeenLastCalledWith(false);

    await act(async () => call.setRoute('earpiece'));
    mockVoice.setCallRoute.mockRejectedValueOnce(new VoiceError('unsupported', 'diagnostics'));
    await act(async () => call.setRoute('bluetooth'));
    expect(mockVoice.setCallRoute.mock.calls).toEqual([['earpiece'], ['bluetooth']]);
    expect(mockToast).toHaveBeenCalledWith({ label: 'voice.error.unsupported', variant: 'danger' });
    expect(haptics.light).toHaveBeenCalledTimes(4);
  });

  test('interrupts immediately, sends nonblank text, and ends the call with haptic feedback', async () => {
    act(() => {
      call.interrupt();
      call.sendText('   ');
      call.sendText('  Wait a moment.  ');
    });
    expect(mockVoice.interruptCall).toHaveBeenCalledTimes(1);
    expect(mockVoice.sendCallText.mock.calls).toEqual([['Wait a moment.']]);

    await act(async () => call.stop());
    expect(mockVoice.stopCall).toHaveBeenCalledTimes(1);
    expect(call.snapshot.phase).toBe('closed');
    expect(haptics.light).toHaveBeenCalledTimes(2);
  });
});
