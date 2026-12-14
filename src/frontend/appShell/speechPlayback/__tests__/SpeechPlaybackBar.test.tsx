import { ActionMenu, Button, type MenuItem } from '@cherrystudio/ui/components';
import { AccessibilityInfo, AppState, Text, View } from 'react-native';
import { cancelAnimation, withRepeat } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceProvider } from '@/frontend/data/PreferenceProvider';
import {
  SPEECH_PLAYBACK_RATE_PREFERENCE,
  type SpeechPlaybackRate,
  type VoiceActivity,
} from '@/shared/contracts/voice';
import type { PreferenceClient } from '@/shared/data/preference';

import { SpeechPlaybackBar, type SpeechPlaybackBarProps } from '../SpeechPlaybackBar';
import { SpeechPlaybackOverlay } from '../SpeechPlaybackOverlay';

jest.mock('react-i18next', () => {
  const catalog = jest.requireActual<Record<string, string>>('@/frontend/i18n/locales/en-us.json');
  return {
    useTranslation: () => ({
      i18n: { resolvedLanguage: 'en-US' },
      t: (key: string, options?: { rate: string }) =>
        options ? catalog[key]?.replace('{{rate}}', options.rate) : key,
    }),
  };
});

jest.mock('uniwind', () => ({ useCSSVariable: (tokens: string[]) => tokens.map(() => '#006600') }));

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/pause', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/play', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);

const mockNativeToast = jest.fn();
const mockVoice = {
  subscribeActivity: () => () => {},
  getActivity: jest.fn<VoiceActivity, []>(),
};
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockVoice,
  usePreference: jest.requireActual('@/frontend/data/hooks/usePreference').usePreference,
}));
jest.mock('@/frontend/appShell/navigation/chat', () => ({ useConversationTarget: () => ({}) }));
jest.mock('expo-router', () => ({ usePathname: () => '/', useRouter: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
jest.mock('@cherrystudio/ui/haptics', () => ({ haptics: { selection: jest.fn() } }));

jest.mock('../../../../../packages/ui/src/components/menu', () => ({
  get ActionMenu() {
    return jest.requireMock('@cherrystudio/ui/components').ActionMenu;
  },
}));
jest.mock('../../../../../packages/ui/src/components/button', () => ({
  get Button() {
    return jest.requireMock('@cherrystudio/ui/components').Button;
  },
}));
jest.mock('../../../../../packages/ui/src/components/loading/spinner', () => ({
  get Spinner() {
    return jest.requireMock('@cherrystudio/ui/components').Spinner;
  },
}));
jest.mock('../../../../../packages/ui/src/components/surface', () => ({
  get Surface() {
    return jest.requireMock('@cherrystudio/ui/components').Surface;
  },
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    PlaybackBar: jest.requireActual('@cherrystudio/ui/components').PlaybackBar,
    ActionMenu: ({ children, ...props }: { children?: unknown }) =>
      createElement('ActionMenu', props, children),
    Button: ({ children, ...props }: { children?: unknown }) =>
      createElement('Button', props, children),
    Spinner: (props: object) => createElement('Spinner', props),
    Surface: ({ children, ...props }: { children?: unknown }) =>
      createElement('Surface', props, children),
    useToast: () => ({ toast: { show: mockNativeToast } }),
  };
});

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => jest.fn(), linear: jest.fn() },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    useSharedValue: (initial: number) => ({ get: () => initial, set: jest.fn() }),
    withDelay: (_d: number, value: number) => value,
    withRepeat: jest.fn((value: number) => value),
    withSequence: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

const renderedBars: ReactTestRenderer[] = [];
const initialAppState = AppState.currentState;

beforeEach(() => {
  jest.clearAllMocks();
  AppState.currentState = 'active';
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(() => ({
    remove: jest.fn(),
  }));
});

afterEach(() => {
  act(() => {
    for (const renderer of renderedBars.splice(0)) renderer.unmount();
  });
  AppState.currentState = initialAppState;
  jest.restoreAllMocks();
});

function renderBar(overrides: Partial<SpeechPlaybackBarProps> = {}) {
  const props: SpeechPlaybackBarProps = {
    title: 'Daily Summary',
    subtitle: 'Cherry Agent',
    phase: 'playing',
    playbackRate: 1,
    canReturnToSource: false,
    onTogglePause: jest.fn(),
    onSelectPlaybackRate: jest.fn(),
    onStop: jest.fn(),
    ...overrides,
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SpeechPlaybackBar {...props} />);
  });
  renderedBars.push(renderer);
  return { props, renderer };
}

test('keeps a single rate trigger between pause and stop and lets the title shrink first', () => {
  const { props, renderer } = renderBar({
    title: 'A very long conversation title that cannot fit on a narrow screen',
    playbackRate: 0.75,
    canReturnToSource: true,
    onReturnToSource: jest.fn(),
  });
  const title = renderer.root
    .findAllByType(Text)
    .find((node) => node.props.children === props.title)!;
  expect(title.props.numberOfLines).toBe(1);
  expect(renderer.root.findByProps({ testID: 'speech-playback-return' }).props.className).toEqual(
    expect.stringContaining('min-w-0 flex-1'),
  );

  const menu = renderer.root.findByType(ActionMenu);
  expect(menu.props.actionTiming).toBe('onSelect');
  const controls = renderer.root
    .findAllByType(View)
    .find((node) => node.props.className?.startsWith('shrink-0 flex-row'))!;
  const buttons = controls.findAllByType(Button);
  expect(buttons).toHaveLength(3);
  const [pause, rate, stop] = buttons;
  expect(pause?.props).toMatchObject({ testID: 'speech-playback-toggle-pause', variant: 'tonal' });
  expect(rate).toBe(menu.findByType(Button));
  expect(rate?.props).toMatchObject({
    accessibilityLabel: 'Playback speed, 0.75 times normal speed',
    hitSlop: 8,
    shape: 'pill',
    size: 'xs',
    testID: 'speech-playback-rate',
    variant: 'ghost',
  });
  expect(menu.findByType(View).props.className).toContain('min-h-12 min-w-12');
  expect(rate?.findByType(Text).props).toMatchObject({
    children: '0.75×',
    className: expect.stringContaining('tabular-nums'),
  });
  expect(stop?.props).toMatchObject({ testID: 'speech-playback-stop', variant: 'ghost' });

  const items: MenuItem[] = menu.props.items;
  expect(items.map(({ label, checked }) => [label, checked])).toEqual([
    ['0.75×', true],
    ['1×', false],
    ['1.25×', false],
    ['1.5×', false],
    ['2×', false],
  ]);
  act(() => items[2]?.onPress());
  expect(props.onSelectPlaybackRate).toHaveBeenCalledWith(1.25);
});

test('the overlay follows the saved rate and updates the checkmark only after persistence', async () => {
  mockVoice.getActivity.mockReturnValue({ kind: 'speaking', key: 'answer', phase: 'paused' });
  let savedRate: SpeechPlaybackRate = 1.5;
  let onCommit: (() => void) | undefined;
  let commit: (() => void) | undefined;
  const set = jest.fn(
    (_key: string, rate: SpeechPlaybackRate) =>
      new Promise<void>((resolve) => {
        commit = () => {
          savedRate = rate;
          onCommit?.();
          resolve();
        };
      }),
  );
  const preference = {
    getCachedValue: jest.fn(() => savedRate),
    subscribeChange: jest.fn(() => (listener: () => void) => {
      onCommit = listener;
      return () => {
        onCommit = undefined;
      };
    }),
    set,
  };

  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <PreferenceProvider preference={preference as unknown as PreferenceClient}>
        <SpeechPlaybackOverlay />
      </PreferenceProvider>,
    );
  });
  const button = () => renderer.root.findByProps({ testID: 'speech-playback-rate' });
  const items = (): MenuItem[] => renderer.root.findByType(ActionMenu).props.items;
  expect(button().findByType(Text).props.children).toBe('1.5×');
  act(() =>
    items()
      .find((item) => item.label === '2×')
      ?.onPress(),
  );
  expect(set).toHaveBeenCalledWith(SPEECH_PLAYBACK_RATE_PREFERENCE, 2, { optimistic: false });
  expect(button().findByType(Text).props.children).toBe('1.5×');

  await act(async () => commit?.());
  expect(button().findByType(Text).props.children).toBe('2×');
  expect(
    items()
      .filter((item) => item.checked)
      .map((item) => item.label),
  ).toEqual(['2×']);
  expect(
    renderer.root.findByProps({ testID: 'speech-playback-toggle-pause' }).props.accessibilityLabel,
  ).toBe('voice.speech.resume');

  set.mockRejectedValueOnce(new Error('write failed'));
  await act(async () =>
    items()
      .find((item) => item.label === '1×')
      ?.onPress(),
  );
  expect(button().findByType(Text).props.children).toBe('2×');
  expect(mockNativeToast).toHaveBeenCalledWith({
    label: 'settings.voice.saveFailed',
    variant: 'danger',
  });
  act(() => renderer.unmount());
});

test('shows preparing spinner with disabled pause control before audio starts', () => {
  const { renderer } = renderBar({ phase: 'preparing' });
  expect(renderer.root.findByProps({ testID: 'speech-playback-spinner' })).toBeTruthy();
  const pauseBtn = renderer.root.findByProps({ testID: 'speech-playback-toggle-pause' });
  expect(pauseBtn.props.disabled).toBe(true);
  expect(renderer.root.findAllByProps({ testID: 'speech-waveform-playing' })).toHaveLength(0);
});

test('shows completed-chunk progress inside info column, active waveform, and pause/stop controls', () => {
  const onTogglePause = jest.fn();
  const onStop = jest.fn();
  const { renderer } = renderBar({
    phase: 'playing',
    progress: { completedChunks: 1, totalChunks: 4 },
    onTogglePause,
    onStop,
  });

  expect(renderer.root.findByProps({ testID: 'speech-waveform-playing' })).toBeTruthy();
  const progress = renderer.root.findByProps({ testID: 'speech-playback-progress' });
  expect(progress.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 25 });

  const pauseBtn = renderer.root.findByProps({ testID: 'speech-playback-toggle-pause' });
  expect(pauseBtn.props.disabled).toBe(false);
  expect(pauseBtn.props.accessibilityLabel).toBe('voice.speech.pause');
  act(() => pauseBtn.props.onPress());
  expect(onTogglePause).toHaveBeenCalledTimes(1);

  const stopBtn = renderer.root.findByProps({ testID: 'speech-playback-stop' });
  act(() => stopBtn.props.onPress());
  expect(onStop).toHaveBeenCalledTimes(1);
});

test('never reports 100% progress before final chunk completes and shows paused controls when away from source', () => {
  const onReturnToSource = jest.fn();
  const { renderer } = renderBar({
    phase: 'paused',
    progress: { completedChunks: 1, totalChunks: 2 },
    canReturnToSource: true,
    onReturnToSource,
  });

  const progress = renderer.root.findByProps({ testID: 'speech-playback-progress' });
  expect(progress.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 50 });

  expect(renderer.root.findByProps({ testID: 'speech-waveform-paused' })).toBeTruthy();
  const resumeBtn = renderer.root.findByProps({ testID: 'speech-playback-toggle-pause' });
  expect(resumeBtn.props.accessibilityLabel).toBe('voice.speech.resume');

  const returnBtn = renderer.root.findByProps({ testID: 'speech-playback-return' });
  expect(returnBtn.props.accessibilityLabel).toBe('voice.speech.returnToConversation');
  act(() => returnBtn.props.onPress());
  expect(onReturnToSource).toHaveBeenCalledTimes(1);

  const nearEnd = renderBar({
    phase: 'playing',
    progress: { completedChunks: 199, totalChunks: 200 },
  });
  expect(
    nearEnd.renderer.root.findByProps({ testID: 'speech-playback-progress' }).props
      .accessibilityValue,
  ).toEqual({ min: 0, max: 100, now: 99 });

  const complete = renderBar({
    phase: 'playing',
    progress: { completedChunks: 200, totalChunks: 200 },
  });
  expect(
    complete.renderer.root.findByProps({ testID: 'speech-playback-progress' }).props
      .accessibilityValue,
  ).toEqual({ min: 0, max: 100, now: 100 });

  const single = renderBar({ phase: 'playing', progress: { completedChunks: 0, totalChunks: 1 } });
  expect(single.renderer.root.findAllByProps({ testID: 'speech-playback-progress' })).toHaveLength(
    0,
  );
});

test.each([true, false])(
  'keeps the waveform still until the native read reports Reduce Motion is %p',
  async (enabled) => {
    const read = Promise.withResolvers<boolean>();
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(read.promise);
    renderBar({ phase: 'playing' });
    expect(withRepeat).not.toHaveBeenCalled();

    await act(async () => read.resolve(enabled));
    if (enabled) {
      expect(cancelAnimation).toHaveBeenCalled();
      expect(withRepeat).not.toHaveBeenCalled();
    } else {
      expect(withRepeat).toHaveBeenCalled();
    }
  },
);
