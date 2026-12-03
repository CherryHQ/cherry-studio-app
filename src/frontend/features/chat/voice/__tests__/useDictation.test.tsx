import { haptics } from '@cherrystudio/ui/haptics';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VoiceError, type DictationOptions } from '@/shared/contracts/voice';

import { useDictation } from '../useDictation';

const mockToast = jest.fn();
const mockConfirm = jest.fn();
// The composer's draft state: functional updates apply to the current draft.
const mockSetDraft = jest.fn((next: string | ((current: string) => string)) => {
  mockDraft = typeof next === 'function' ? next(mockDraft) : next;
});
const mockStartDictation = jest.fn();
const mockRouterPush = jest.fn();
const mockDraftEditListeners = new Set<() => void>();
const mockSubscribeDraftEdits = (listener: () => void) => {
  mockDraftEditListeners.add(listener);
  return () => {
    mockDraftEditListeners.delete(listener);
  };
};
let mockDraft = '';
let mockFocused = true;
let mockSessionKey: string;
let mockSessionSetDraft: typeof mockSetDraft;

jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { light: jest.fn() },
}));

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    const focused = mockFocused;
    useEffect(() => (focused ? effect() : undefined), [effect, focused]);
  },
  useRouter: () => ({ push: mockRouterPush }),
}));

jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: { confirm: mockConfirm } }),
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/components/Composer', () => ({
  useComposerActions: () => ({
    getState: () => ({ draft: mockDraft, attachments: [], isSubmitting: false }),
    setDraft: mockSessionSetDraft,
    subscribeDraftEdits: mockSubscribeDraftEdits,
  }),
  useComposerMeta: () => ({ sessionKey: mockSessionKey }),
}));
jest.mock('@/frontend/components/AiFailure', () => ({ aiFailureReasonTitleKey: () => undefined }));
jest.mock('@/frontend/data', () => ({
  useBackendModule: (key: string) =>
    key === 'voice' ? { startDictation: mockStartDictation } : { openSystemSettings: jest.fn() },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('dictation into the composer draft', () => {
  let renderer: ReactTestRenderer;
  let dictation: ReturnType<typeof useDictation>;
  let options: DictationOptions;
  let result: ReturnType<typeof deferred<string>>;

  function Probe() {
    dictation = useDictation();
    return null;
  }

  function editDraft(text: string) {
    mockDraftEditListeners.forEach((listener) => listener());
    mockDraft = text;
    renderer.update(<Probe />);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockDraftEditListeners.clear();
    mockFocused = true;
    mockSessionKey = 'first';
    mockSessionSetDraft = mockSetDraft;
    mockDraft = 'Meeting notes:';
    result = deferred<string>();
    mockStartDictation.mockImplementation(async (start: DictationOptions) => {
      options = start;
      start.signal?.addEventListener('abort', () => result.reject(start.signal?.reason));
      return { result: result.promise, stop: jest.fn() };
    });
    act(() => {
      renderer = create(<Probe />);
    });
  });

  afterEach(async () => act(async () => renderer.unmount()));

  test('live text follows what was typed and the final transcript replaces it', async () => {
    await act(async () => {
      void dictation.start();
    });
    expect(dictation.state).toBe('listening');
    expect(haptics.light).toHaveBeenCalledTimes(1);
    act(() => options.onText?.('first draft'));
    expect(mockDraft).toBe('Meeting notes: first draft');
    await act(async () => result.resolve('final words'));
    expect(mockDraft).toBe('Meeting notes: final words');
    expect(dictation.state).toBe('idle');
  });

  test.each([
    ['sending', ''],
    ['typing', 'Meeting notes: first, edited'],
  ])('%s during dictation cancels it and hands the draft back', async (_action, edited) => {
    await act(async () => {
      void dictation.start();
    });
    act(() => options.onText?.('first'));
    act(() => editDraft(edited));
    expect(options.signal?.aborted).toBe(true);
    await act(async () => undefined);
    expect(mockDraft).toBe(edited);
    expect(dictation.state).toBe('idle');
    expect(mockToast).not.toHaveBeenCalled();
  });

  test('typing before the first recognition result cancels dictation', async () => {
    await act(async () => {
      void dictation.start();
    });
    act(() => editDraft('Meeting notes: typed instead'));
    expect(options.signal?.aborted).toBe(true);
    await act(async () => undefined);
    expect(mockDraft).toBe('Meeting notes: typed instead');
  });

  test.each(['', 'first', 'first second'])(
    'editing an initially empty draft back to %j cancels capture without restoring older text',
    async (edited) => {
      mockDraft = '';
      act(() => renderer.update(<Probe />));
      await act(async () => {
        void dictation.start();
      });
      act(() => options.onText?.('first'));
      act(() => options.onText?.('first second'));

      // Empty text and earlier recognition results are still explicit user edits.
      await act(async () => editDraft(edited));
      act(() => options.onText?.('late recognition'));

      expect(options.signal?.aborted).toBe(true);
      expect(mockDraft).toBe(edited);
      expect(dictation.state).toBe('idle');
      expect(mockToast).not.toHaveBeenCalled();
    },
  );

  test('leaving the route cancels capture even while the composer stays mounted', async () => {
    await act(async () => {
      void dictation.start();
    });
    act(() => options.onText?.('partial words'));

    await act(async () => {
      mockFocused = false;
      renderer.update(<Probe />);
    });
    expect(options.signal?.aborted).toBe(true);
    expect(mockDraft).toBe('Meeting notes:');
    expect(dictation.state).toBe('idle');
    expect(mockToast).not.toHaveBeenCalled();

    act(() => {
      mockFocused = true;
      renderer.update(<Probe />);
    });
    expect(mockStartDictation).toHaveBeenCalledTimes(1);
  });

  test('switching sessions while focused restores only the old draft and ignores late audio callbacks', async () => {
    mockStartDictation.mockImplementationOnce(async (start: DictationOptions) => {
      options = start;
      return { result: result.promise, stop: jest.fn() };
    });
    await act(async () => {
      void dictation.start();
    });
    act(() => {
      options.onText?.('partial words');
      options.onLevel?.(0.5);
    });
    expect(mockDraft).toBe('Meeting notes: partial words');
    expect(dictation).toMatchObject({ state: 'listening', level: 0.5 });

    const secondSetDraft = jest.fn();
    act(() => {
      mockSessionKey = 'second';
      mockSessionSetDraft = secondSetDraft;
      renderer.update(<Probe />);
    });
    expect(options.signal?.aborted).toBe(true);
    expect(mockDraft).toBe('Meeting notes:');
    expect(dictation).toMatchObject({ state: 'idle', level: 0 });

    act(() => {
      options.onText?.('late words');
      options.onLevel?.(1);
      options.onTranscribing?.();
    });
    await act(async () => result.resolve('late final words'));
    expect(mockDraft).toBe('Meeting notes:');
    expect(secondSetDraft).not.toHaveBeenCalled();
    expect(dictation).toMatchObject({ state: 'idle', level: 0 });
  });

  test('cancelling before a queued final result is applied still discards dictation', async () => {
    await act(async () => {
      void dictation.start();
    });
    act(() => options.onText?.('partial words'));
    await act(async () => {
      result.resolve('final words');
      dictation.cancel();
    });
    expect(mockDraft).toBe('Meeting notes:');
    expect(dictation.state).toBe('idle');
    expect(mockToast).not.toHaveBeenCalled();
  });

  test('cancelling restores the draft as it was, without an error', async () => {
    await act(async () => {
      void dictation.start();
    });
    act(() => options.onText?.('half a sentence'));
    await act(async () => dictation.cancel());
    expect(mockDraft).toBe('Meeting notes:');
    expect(mockToast).not.toHaveBeenCalled();
  });

  test('a failure, including the app ending dictation, restores the draft and reports it', async () => {
    await act(async () => {
      void dictation.start();
    });
    act(() => options.onText?.('half a sentence'));
    await act(async () => result.reject(new DOMException('backgrounded', 'AbortError')));
    expect(mockDraft).toBe('Meeting notes:');
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'voice.error.failed' }),
    );
    expect(dictation.state).toBe('idle');
  });

  test('a blocked permission offers system settings instead of a toast', async () => {
    mockStartDictation.mockRejectedValueOnce(new VoiceError('permission-blocked', 'denied'));
    await act(async () => dictation.start());
    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: 'settings.permissions.openSystemSettings' }),
    );
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockDraft).toBe('Meeting notes:');
  });

  test('a missing recognition default explains system setup without losing the draft', async () => {
    mockStartDictation.mockRejectedValueOnce(
      new VoiceError('recognition-not-configured', 'missing'),
    );
    await act(async () => dictation.start());
    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'settings.voice.dictation.systemSettings',
        description: expect.stringContaining('settings.voice.dictation.setupRequired'),
        confirmLabel: 'settings.permissions.openSystemSettings',
      }),
    );
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockDraft).toBe('Meeting notes:');
    expect(dictation.state).toBe('idle');
  });

  test('a missing cloud credential opens the DeepSeek model provider without a toast', async () => {
    mockStartDictation.mockRejectedValueOnce(new VoiceError('service-not-configured', 'missing'));
    await act(async () => dictation.start());
    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/settings/provider/[providerId]',
      params: { providerId: 'deepseek', providerName: 'DeepSeek' },
    });
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockDraft).toBe('Meeting notes:');
  });
});
