import type { ReactNode } from 'react';
import { AccessibilityInfo, AppState, Modal, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { haptics } from '../../../haptics';
import { type VisualThemePack, VisualThemeProvider } from '../../../visual-theme-contract';
import { VoiceVisualizer } from '../voice-visualizer';
import type { VoiceVisualRendererProps } from '../voice-visualizer.types';

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: 'LinearGradient',
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));

jest.mock('../../../haptics', () => ({
  haptics: { light: jest.fn() },
}));

jest.mock('heroui-native/spinner', () => ({
  Spinner: 'HeroSpinner',
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: `resolved:${className}`,
    borderColor: `resolved:${className}`,
    color: '#000000',
  }),
  useUniwind: () => ({ theme: 'light' }),
  withUniwind: (component: unknown) => component,
}));

const mockSetFrameActive = jest.fn();

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: MockView },
    Easing: { bezier: () => () => 0, linear: () => 0 },
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useFrameCallback: () => ({ setActive: mockSetFrameActive }),
    useReducedMotion: () => false,
    useSharedValue: (initial: number) =>
      React.useRef({ get: () => initial, set: jest.fn() }).current,
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

function CustomVoiceRenderer(props: VoiceVisualRendererProps) {
  return (
    <View testID={`custom-${props.placement}`}>
      <Text testID="custom-scheme">{props.colorScheme}</Text>
    </View>
  );
}

const gpuPack: VisualThemePack = {
  id: 'living-light',
  surfaces: {
    voice: CustomVoiceRenderer,
  },
};

const rawLevel = { get: () => 0.25, set: jest.fn() } as never;

let renderer: ReactTestRenderer | undefined;

let originalAppState: typeof AppState.currentState;

beforeEach(() => {
  jest.clearAllMocks();
  originalAppState = AppState.currentState;
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: originalAppState,
  });
  jest.restoreAllMocks();
});

function findHostViewsByTestId(root: ReactTestRenderer['root'], testID: string) {
  return root.findAllByType(View).filter((node) => node.props.testID === testID);
}

test('renders nothing while idle and mounts base monochrome bars when listening', async () => {
  await act(async () => {
    renderer = create(
      <VoiceVisualizer phase="idle" rawLevel={rawLevel}>
        <VoiceVisualizer.Stage testID="stage" />
        <VoiceVisualizer.Backdrop testID="backdrop" />
      </VoiceVisualizer>,
    );
  });
  expect(findHostViewsByTestId(renderer!.root, 'stage')).toHaveLength(0);
  expect(findHostViewsByTestId(renderer!.root, 'backdrop')).toHaveLength(0);
  expect(mockSetFrameActive).toHaveBeenCalledWith(false);

  await act(async () => {
    renderer!.update(
      <VoiceVisualizer phase="listening" rawLevel={rawLevel}>
        <VoiceVisualizer.Stage testID="stage" />
        <VoiceVisualizer.Backdrop testID="backdrop" />
      </VoiceVisualizer>,
    );
  });
  expect(findHostViewsByTestId(renderer!.root, 'stage')).toHaveLength(1);
  const backdropViews = findHostViewsByTestId(renderer!.root, 'backdrop');
  expect(backdropViews).toHaveLength(1);
  expect(backdropViews[0]?.props.style).toEqual({ height: 132, width: '100%' });
  expect(mockSetFrameActive).toHaveBeenLastCalledWith(true);
});

test('preserves VoiceVisualizerContext across an external host portal component', async () => {
  function PassThroughHost({ children }: { children?: ReactNode }) {
    return <View testID="external-host">{children}</View>;
  }

  await act(async () => {
    renderer = create(
      <VoiceVisualizer phase="listening" rawLevel={rawLevel} renderer={CustomVoiceRenderer}>
        <VoiceVisualizer.Backdrop height={120} host={PassThroughHost} testID="backdrop" />
      </VoiceVisualizer>,
    );
  });
  expect(findHostViewsByTestId(renderer!.root, 'external-host')).toHaveLength(1);
  expect(findHostViewsByTestId(renderer!.root, 'custom-backdrop')).toHaveLength(1);
});

test('supports explicit custom renderer and falls back to monochrome bars when omitted', async () => {
  await act(async () => {
    renderer = create(
      <VoiceVisualizer phase="listening" rawLevel={rawLevel} renderer={CustomVoiceRenderer}>
        <VoiceVisualizer.Stage testID="stage" />
      </VoiceVisualizer>,
    );
  });
  expect(findHostViewsByTestId(renderer!.root, 'custom-stage')).toHaveLength(1);

  await act(async () => {
    renderer!.update(
      <VoiceVisualizer phase="listening" rawLevel={rawLevel}>
        <VoiceVisualizer.Stage testID="stage" />
      </VoiceVisualizer>,
    );
  });
  expect(findHostViewsByTestId(renderer!.root, 'custom-stage')).toHaveLength(0);
  expect(findHostViewsByTestId(renderer!.root, 'stage')).toHaveLength(1);
});

test('uses pluggable pack renderer only when reducedMotion is false and falls back cleanly', async () => {
  await act(async () => {
    renderer = create(
      <VisualThemeProvider pack={gpuPack} reducedMotion={false}>
        <VoiceVisualizer phase="listening" rawLevel={rawLevel}>
          <VoiceVisualizer.Stage testID="stage" />
        </VoiceVisualizer>
      </VisualThemeProvider>,
    );
  });
  expect(findHostViewsByTestId(renderer!.root, 'custom-stage')).toHaveLength(1);

  await act(async () => {
    renderer!.update(
      <VisualThemeProvider pack={gpuPack} reducedMotion>
        <VoiceVisualizer phase="listening" rawLevel={rawLevel}>
          <VoiceVisualizer.Stage testID="stage" />
        </VoiceVisualizer>
      </VisualThemeProvider>,
    );
  });
  expect(findHostViewsByTestId(renderer!.root, 'custom-stage')).toHaveLength(0);
  expect(findHostViewsByTestId(renderer!.root, 'stage')).toHaveLength(1);
});

test('VoiceVisualizer.Overlay frames safe-area dictation slots, tactile actions, status, and finishing spinner', async () => {
  const onCancel = jest.fn();
  const onFinish = jest.fn();
  const onShow = jest.fn();

  await act(async () => {
    renderer = create(
      <VoiceVisualizer.Overlay
        cancelLabel="Cancel"
        finishLabel="Finish"
        onCancel={onCancel}
        onFinish={onFinish}
        onShow={onShow}
        phase="listening"
        rawLevel={rawLevel}
        status={<Text testID="overlay-status">Listening</Text>}
        transcript={<Text testID="overlay-transcript">Draft text</Text>}
      />,
    );
    await Promise.resolve();
  });

  act(() => {
    renderer!.root.findByType(Modal).props.onShow?.();
  });
  expect(onShow).toHaveBeenCalledTimes(1);
  expect(renderer!.root.findByProps({ testID: 'overlay-status' }).props.children).toBe('Listening');
  expect(renderer!.root.findByProps({ testID: 'overlay-transcript' }).props.children).toBe(
    'Draft text',
  );
  expect(renderer!.root.findAllByProps({ testID: 'chat-voice-backdrop' }).length).toBeGreaterThan(
    0,
  );
  expect(renderer!.root.findAllByProps({ testID: 'chat-voice-waveform' }).length).toBeGreaterThan(
    0,
  );

  act(() => {
    renderer!.root.findByProps({ testID: 'chat-composer-dictation-cancel' }).props.onPress();
    renderer!.root.findByProps({ testID: 'chat-voice-finish' }).props.onPress();
  });
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onFinish).toHaveBeenCalledTimes(1);
  expect(haptics.light).toHaveBeenCalledTimes(2);

  await act(async () => {
    renderer!.update(
      <VoiceVisualizer.Overlay
        cancelLabel="Cancel"
        finishLabel="Finish"
        onCancel={onCancel}
        onFinish={onFinish}
        phase="finishing"
        rawLevel={rawLevel}
      />,
    );
  });
  expect(renderer!.root.findByProps({ testID: 'chat-voice-finish' }).props.disabled).toBe(true);
  expect(
    renderer!.root.findAllByProps({ testID: 'chat-voice-transcribing' }).length,
  ).toBeGreaterThan(0);
});
