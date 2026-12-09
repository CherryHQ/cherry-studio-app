import type { ReactNode } from 'react';
import { AccessibilityInfo, AppState, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  type VisualThemePack,
  VisualThemeProvider,
  type VoiceVisualRendererProps,
} from '../../../visual-theme-contract';
import { VoiceVisualizer } from '../voice-visualizer';

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: 'LinearGradient',
}));

jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({
    backgroundColor: `resolved:${className}`,
    borderColor: `resolved:${className}`,
  }),
  useUniwind: () => ({ theme: 'light' }),
}));

const mockSetFrameActive = jest.fn();

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View: MockView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: MockView },
    useAnimatedStyle: (factory: () => object) => factory(),
    useFrameCallback: () => ({ setActive: mockSetFrameActive }),
    useReducedMotion: () => false,
    useSharedValue: (initial: number) =>
      React.useRef({ get: () => initial, set: jest.fn() }).current,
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
      <VisualThemeProvider pack={gpuPack} reducedMotion={false}>
        <VoiceVisualizer phase="listening" rawLevel={rawLevel}>
          <VoiceVisualizer.Backdrop height={120} host={PassThroughHost} testID="backdrop" />
        </VoiceVisualizer>
      </VisualThemeProvider>,
    );
  });
  expect(findHostViewsByTestId(renderer!.root, 'external-host')).toHaveLength(1);
  expect(findHostViewsByTestId(renderer!.root, 'custom-backdrop')).toHaveLength(1);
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
