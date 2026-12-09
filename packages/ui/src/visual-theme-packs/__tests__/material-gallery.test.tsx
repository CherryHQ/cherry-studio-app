import { AccessibilityInfo, AppState } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MaterialGallery, type MaterialGalleryOption } from '../material-gallery';

let mockColorScheme: 'light' | 'dark' = 'dark';
let mockPreparedPackReady = true;
const mockThinkingDecoration = jest.fn((_props?: Record<string, unknown>) => null);
const mockVoiceRenderer = jest.fn((_props?: Record<string, unknown>) => null);
const mockComposerDecoration = jest.fn((_props?: Record<string, unknown>) => null);
const mockUseShaderClock = jest.fn((_args?: unknown) => ({
  get: () => 0,
  set: jest.fn(),
  value: 0,
}));

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: mockColorScheme }),
}));

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => () => 0, linear: () => 0 },
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => false,
    useSharedValue: (initial: number) => ({ get: () => initial, set: jest.fn(), value: initial }),
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

jest.mock('../engine/use-shader-clock', () => ({
  useShaderClock: (args: unknown) => mockUseShaderClock(args),
}));

jest.mock('../registry', () => ({
  usePreparedVisualThemePack: (id: string) =>
    mockPreparedPackReady && id !== 'default'
      ? {
          id,
          surfaces: {
            composer: (props: Record<string, unknown>) => {
              mockComposerDecoration(props);
              return null;
            },
            thinking: (props: Record<string, unknown>) => {
              mockThinkingDecoration(props);
              return null;
            },
            voice: (props: Record<string, unknown>) => {
              mockVoiceRenderer(props);
              return null;
            },
          },
        }
      : null,
}));

const OPTIONS: readonly MaterialGalleryOption[] = [
  {
    accessibilityHint: undefined,
    description: 'Clean monochrome',
    id: 'default',
    label: 'Default',
  },
  {
    accessibilityHint: 'Disabled in Reduce Motion',
    description: 'Prismatic aura',
    id: 'living-light',
    label: 'Living Light',
  },
  {
    accessibilityHint: 'Disabled in Reduce Motion',
    description: 'Liquid chrome',
    id: 'liquid-mercury',
    label: 'Liquid Mercury',
  },
  {
    accessibilityHint: 'Disabled in Reduce Motion',
    description: 'Starfield prism',
    id: 'kinetic-stardust',
    label: 'Kinetic Stardust',
  },
  {
    accessibilityHint: 'Disabled in Reduce Motion',
    description: 'Warm amber',
    id: 'solar-amber',
    label: 'Solar Amber',
  },
];

let renderer: ReactTestRenderer | undefined;
let originalAppState: typeof AppState.currentState;

beforeEach(() => {
  jest.clearAllMocks();
  mockColorScheme = 'dark';
  mockPreparedPackReady = true;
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

test('renders 2-column rows with trailing spacer, live preview stages, and fires onSelect', async () => {
  const onSelect = jest.fn();

  await act(async () => {
    renderer = create(
      <MaterialGallery onSelect={onSelect} options={OPTIONS} selectedId="living-light" />,
    );
    await Promise.resolve();
  });

  const rows = renderer!.root.findAll(
    (node) => typeof node.type === 'string' && node.props.testID === 'material-theme-row',
  );
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row.children).toHaveLength(2);
  }
  expect(
    renderer!.root.findAll(
      (node) => typeof node.type === 'string' && node.props.testID === 'material-theme-row-spacer',
    ),
  ).toHaveLength(1);

  expect(mockUseShaderClock).toHaveBeenCalledWith({
    initialTime: 1.8,
    paused: false,
    reducedMotion: false,
    tier: 'ambient',
  });
  expect(mockUseShaderClock).toHaveBeenCalledWith({
    initialTime: 1.8,
    paused: true,
    reducedMotion: false,
    tier: 'ambient',
  });
  // Only the selected GPU card runs unpaused; the 3 unselected GPU cards stay paused.
  expect(
    mockUseShaderClock.mock.calls.filter(([args]) => !(args as { paused: boolean }).paused),
  ).toHaveLength(1);
  expect(mockThinkingDecoration).toHaveBeenCalledWith(
    expect.objectContaining({ colorScheme: 'dark', paused: false, reducedMotion: false }),
  );
  expect(mockThinkingDecoration).toHaveBeenCalledWith(
    expect.objectContaining({ colorScheme: 'dark', paused: true, reducedMotion: false }),
  );
  expect(mockVoiceRenderer).toHaveBeenCalledWith(
    expect.objectContaining({
      colorScheme: 'dark',
      height: 56,
      paused: false,
      placement: 'stage',
      width: 160,
    }),
  );
  expect(mockComposerDecoration).not.toHaveBeenCalled();

  const solarCard = renderer!.root.findByProps({ testID: 'visual-theme-option-solar-amber' });
  act(() => {
    solarCard.props.onPress();
  });
  expect(onSelect).toHaveBeenCalledWith('solar-amber');
});

test('disables pack options with Reduce Motion hint and pauses GPU shaders when disabled', async () => {
  const onSelect = jest.fn();

  await act(async () => {
    renderer = create(
      <MaterialGallery
        disabled
        onSelect={onSelect}
        options={OPTIONS}
        paused
        reducedMotion
        selectedId="default"
      />,
    );
    await Promise.resolve();
  });

  const defaultOption = renderer!.root.findByProps({ testID: 'visual-theme-option-default' });
  const livingOption = renderer!.root.findByProps({ testID: 'visual-theme-option-living-light' });

  expect(defaultOption.props.disabled).toBe(false);
  expect(defaultOption.props.accessibilityState).toEqual({ checked: true, disabled: false });
  expect(livingOption.props.disabled).toBe(true);
  expect(livingOption.props.accessibilityHint).toBe('Disabled in Reduce Motion');
  expect(livingOption.props.accessibilityState).toEqual({ checked: false, disabled: true });

  expect(mockUseShaderClock).toHaveBeenCalledWith({
    initialTime: 1.8,
    paused: true,
    reducedMotion: true,
    tier: 'ambient',
  });
  expect(mockThinkingDecoration).toHaveBeenCalledWith(
    expect.objectContaining({ paused: true, reducedMotion: true }),
  );
});

test('renders static fallback preview while pack shaders prewarm asynchronously', async () => {
  mockPreparedPackReady = false;

  await act(async () => {
    renderer = create(
      <MaterialGallery onSelect={jest.fn()} options={OPTIONS} selectedId="living-light" />,
    );
    await Promise.resolve();
  });

  expect(mockThinkingDecoration).not.toHaveBeenCalled();
  expect(mockVoiceRenderer).not.toHaveBeenCalled();
  expect(mockComposerDecoration).not.toHaveBeenCalled();
});
