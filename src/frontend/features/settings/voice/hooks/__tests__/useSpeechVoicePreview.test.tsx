import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { loadLocaleCatalog } from '@/frontend/i18n/resources';
import { VOICE_ENGINE_DEFINITIONS, VoiceError, type SpeakOptions } from '@/shared/contracts/voice';

import { useSpeechVoicePreview } from '../useSpeechVoicePreview';

const mockSpeak = jest.fn<Promise<void>, [string, SpeakOptions]>();
const mockVoice = { speak: mockSpeak };
const mockShow = jest.fn();
const mockInvalidate = jest.fn();
let mockFocused = true;

jest.mock('@/frontend/data', () => ({ useBackendModule: () => mockVoice }));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockShow } }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'zh-CN' } }),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    const focused = mockFocused;
    useEffect(() => (focused ? effect() : undefined), [effect, focused]);
  },
}));

function Control(_props: ReturnType<typeof useSpeechVoicePreview>) {
  return null;
}

function Harness({ engine = 'system' }: { engine?: 'system' | 'deepseek' | 'mili' }) {
  return <Control {...useSpeechVoicePreview(engine)} />;
}

describe('useSpeechVoicePreview', () => {
  let renderer: ReactTestRenderer;
  let appStateListener: ((state: AppStateStatus) => void) | undefined;
  const controls = () => renderer.root.findByType(Control).props;
  const signal = (call: number) => mockSpeak.mock.calls[call]![1].signal!;

  beforeEach(() => {
    mockFocused = true;
    mockShow.mockClear();
    mockSpeak.mockReset().mockImplementation(() => new Promise(() => {}));
    appStateListener = undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    });
    act(() => {
      renderer = create(<Harness />);
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    jest.restoreAllMocks();
  });

  test('speaks the tapped voice with a sample for its language and resets after playback', async () => {
    let finish!: () => void;
    mockSpeak.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    act(() => void controls().toggle('taiwan', 'zh_TW'));

    expect(controls().activeVoice).toBe('taiwan');
    expect(mockSpeak).toHaveBeenCalledWith(
      loadLocaleCatalog('zh-TW')['settings.voice.preview.sample'],
      {
        inputFormat: 'plainText',
        preview: { engine: 'system', voiceId: 'taiwan' },
        signal: signal(0),
      },
    );

    await act(async () => finish());
    expect(controls().activeVoice).toBeNull();
  });

  test.each([
    { engine: 'system', voiceId: '' },
    { engine: 'deepseek', voiceId: 'tide' },
  ] as const)(
    'uses the app language for $engine voice "$voiceId" without a voice locale',
    ({ engine, voiceId }) => {
      act(() => renderer.update(<Harness engine={engine} />));
      act(() => void controls().toggle(voiceId));

      expect(controls().activeVoice).toBe(voiceId);
      expect(mockSpeak).toHaveBeenCalledWith(
        loadLocaleCatalog('zh-CN')['settings.voice.preview.sample'],
        {
          inputFormat: 'plainText',
          preview: { engine, voiceId },
          signal: signal(0),
        },
      );
    },
  );

  test('cancels the previous request on switch and stops when tapping the active voice', async () => {
    let rejectFirst!: (error: Error) => void;
    mockSpeak.mockImplementationOnce(
      () => new Promise<void>((_resolve, reject) => (rejectFirst = reject)),
    );
    act(() => void controls().toggle('first'));
    act(() => void controls().toggle('second'));
    expect(signal(0).aborted).toBe(true);
    expect(signal(1).aborted).toBe(false);

    await act(async () => rejectFirst(new Error('Stopped during native playback')));
    expect(controls().activeVoice).toBe('second');
    expect(mockShow).not.toHaveBeenCalled();

    act(() => void controls().toggle('second'));
    expect(signal(1).aborted).toBe(true);
    expect(controls().activeVoice).toBeNull();
    expect(mockSpeak).toHaveBeenCalledTimes(2);
  });

  test('aborts on navigation blur and on unmount', () => {
    act(() => void controls().toggle('first'));
    mockFocused = false;
    act(() => renderer.update(<Harness />));
    expect(signal(0).aborted).toBe(true);
    expect(controls().activeVoice).toBeNull();
    act(() => void controls().toggle('first'));
    expect(mockSpeak).toHaveBeenCalledTimes(1);

    mockFocused = true;
    act(() => renderer.update(<Harness />));
    act(() => void controls().toggle('second'));
    act(() => renderer.unmount());
    expect(signal(1).aborted).toBe(true);
  });

  test.each(['inactive', 'background'] as const)('cancels an active preview on %s', (state) => {
    act(() => void controls().toggle('first'));
    expect(controls().activeVoice).toBe('first');

    act(() => appStateListener?.(state));

    expect(signal(0).aborted).toBe(true);
    expect(controls().activeVoice).toBeNull();
  });

  test('a failed model open refreshes the available voices in the open picker', async () => {
    act(() => renderer.update(<Harness engine="mili" />));
    mockSpeak.mockRejectedValueOnce(new VoiceError('model-load-failed', 'Cannot open voice'));
    await act(async () => controls().toggle('suqing'));
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    expect(mockShow).toHaveBeenCalledWith({
      label: 'settings.voice.model.loadFailed',
      variant: 'danger',
    });
  });

  test.each([
    {
      error: new VoiceError('service-not-configured', 'Missing credentials', {
        engine: 'deepseek',
      }),
      label: VOICE_ENGINE_DEFINITIONS.deepseek.provider.setupMessage,
    },
    {
      error: new VoiceError('service-not-configured', 'Unknown provider'),
      label: 'voice.error.serviceNotConfigured',
    },
    {
      error: new VoiceError('unsupported', 'Native engine unavailable'),
      label: 'voice.error.unsupported',
    },
    { error: new Error('Native playback failed'), label: 'settings.voice.preview.failed' },
  ])(
    'clears the active control and reports $label when playback fails',
    async ({ error, label }) => {
      mockSpeak.mockRejectedValueOnce(error);
      await act(async () => controls().toggle('first'));

      expect(controls().activeVoice).toBeNull();
      expect(mockShow).toHaveBeenCalledWith({ label, variant: 'danger' });
    },
  );
});
