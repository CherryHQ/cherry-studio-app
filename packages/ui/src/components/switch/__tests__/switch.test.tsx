import { I18nManager, View } from 'react-native';
import { ReduceMotion, withSpring } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { haptics } from '../../../haptics';
import { spring } from '../../../motion';
import { Switch } from '../switch';

jest.mock('../../../haptics', () => ({
  haptics: { selection: jest.fn() },
}));

let mockReducedMotion = false;
let mockReducedTransparency = false;

jest.mock('../../../motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('../../../transparency-preferences', () => ({
  useLiveReducedTransparency: () => mockReducedTransparency,
}));

jest.mock('../../../materials/glass-lens', () => {
  const React = jest.requireActual('react');
  return {
    GLASS_LENS_BLEED_X: 24,
    GLASS_LENS_BLEED_Y: 20,
    GlassLens: (props: object) => React.createElement('GlassLens', props),
    LENS_BLOOM_TIMING: { duration: 130, easing: 'settle', reduceMotion: 'never' },
    LENS_SETTLE_TIMING: { duration: 180, easing: 'settle', reduceMotion: 'never' },
    useGlassLensPhase: jest.requireActual('../../../materials/glass-lens/use-glass-lens-phase')
      .useGlassLensPhase,
    useGlassLensSnapshot: (_ref: unknown, options: { active: boolean; enabled: boolean }) =>
      options.active && options.enabled ? ({} as object) : null,
  };
});

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { Never: 'never' },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: (read: () => object) => read(),
    useDerivedValue: (read: () => number) => ({ get: read }),
    useSharedValue: (initial: number) => {
      const value = React.useRef(initial);
      return { get: () => value.current, set: (next: number) => (value.current = next) };
    },
    withSequence: jest.fn((...values: number[]) => values.at(-1) ?? 0),
    withSpring: jest.fn((target: number) => target),
    withTiming: jest.fn((target: number) => target),
  };
});

// A locked switch explains itself through the info popover, whose motion needs native Reanimated.
jest.mock('../../info-popover', () => ({ InfoPopover: () => null }));

jest.mock('../switch-control/switch-control', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  return {
    SwitchControl: (props: object) =>
      React.createElement(View, { ...props, mockComponent: 'switch-control' }),
  };
});

const { SwitchControl: FallbackSwitchControl } = jest.requireActual(
  '../switch-control/switch-control.tsx',
) as {
  SwitchControl: (typeof import('../switch-control/switch-control'))['SwitchControl'];
};

describe('Switch', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    mockReducedTransparency = false;
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  test('exposes controlled switch state and requests the opposite value on press', () => {
    const onValueChange = jest.fn();

    act(() => {
      renderer = create(
        <FallbackSwitchControl
          accessibilityLabel="Airplane mode"
          onValueChange={onValueChange}
          value
        />,
      );
    });

    const control = renderer!.root.findByProps({ accessibilityRole: 'switch' });
    expect(control.props).toMatchObject({
      accessibilityLabel: 'Airplane mode',
      accessibilityRole: 'switch',
      accessibilityState: { checked: true, disabled: false },
    });

    act(() => control.props.onPress());
    expect(onValueChange).toHaveBeenCalledWith(false);
    expect(control.props.accessibilityState.checked).toBe(true);
  });

  test('keeps a disabled indicator hidden from touch and accessibility', () => {
    act(() => {
      renderer = create(
        <FallbackSwitchControl
          accessibilityElementsHidden
          disabled
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          value={false}
        />,
      );
    });

    expect(renderer!.root.findByProps({ accessibilityRole: 'switch' }).props).toMatchObject({
      accessibilityElementsHidden: true,
      accessibilityState: { checked: false, disabled: true },
      disabled: true,
      importantForAccessibility: 'no-hide-descendants',
      onPress: undefined,
      pointerEvents: 'none',
    });
  });

  test.each([
    ['sm', 16],
    ['default', 20],
    ['lg', 20],
  ] as const)('starts the %s thumb settled and slides on controlled changes', (size, distance) => {
    const render = (value: boolean) => <FallbackSwitchControl size={size} value={value} />;
    const thumbStyle = () =>
      renderer!.root.find((node) => node.type === View && node.props.style?.transform).props.style;

    act(() => {
      renderer = create(render(true));
    });
    expect(thumbStyle()).toEqual({ transform: [{ translateX: distance }] });
    expect(withSpring).not.toHaveBeenCalled();

    act(() => renderer!.update(render(false)));
    expect(
      renderer!.root.findByProps({ accessibilityRole: 'switch' }).props.accessibilityState,
    ).toEqual({ checked: false, disabled: false });
    const config = { ...spring.tactile, reduceMotion: ReduceMotion.Never };
    expect(withSpring).toHaveBeenLastCalledWith(0, config);

    act(() => renderer!.update(render(true)));
    expect(withSpring).toHaveBeenLastCalledWith(distance, config);
  });

  test('snaps to the logical track end with reduced motion in RTL', () => {
    mockReducedMotion = true;
    jest.replaceProperty(I18nManager, 'isRTL', true);
    act(() => {
      renderer = create(<FallbackSwitchControl value={false} />);
    });
    act(() => renderer!.update(<FallbackSwitchControl value />));
    const thumb = renderer!.root.find((node) => node.type === View && node.props.style?.transform);
    expect(thumb.props.style.transform).toEqual([{ translateX: -20 }]);
    expect(withSpring).not.toHaveBeenCalled();

    mockReducedMotion = false;
    act(() => renderer!.update(<FallbackSwitchControl value={false} />));
    expect(withSpring).toHaveBeenCalledWith(0, {
      ...spring.tactile,
      reduceMotion: ReduceMotion.Never,
    });
  });

  test('snaps without springing when recyclingKey changes in a recycled list', () => {
    act(() => {
      renderer = create(<FallbackSwitchControl recyclingKey="provider-a" value />);
    });
    expect(withSpring).not.toHaveBeenCalled();

    act(() => renderer!.update(<FallbackSwitchControl recyclingKey="provider-b" value={false} />));
    act(() => renderer!.update(<FallbackSwitchControl recyclingKey="provider-b" value={false} />));
    const thumb = renderer!.root.find((node) => node.type === View && node.props.style?.transform);
    expect(thumb.props.style.transform).toEqual([{ translateX: 0 }]);
    expect(withSpring).not.toHaveBeenCalled();
  });

  test('owns the press and keeps the control presentational', () => {
    const onValueChange = jest.fn();
    const stopPropagation = jest.fn();

    act(() => {
      renderer = create(
        <Switch
          accessibilityLabel="Airplane mode"
          onValueChange={onValueChange}
          testID="airplane-mode"
          value
        />,
      );
    });

    const pressOwner = renderer!.root.find(
      (node) =>
        node.props.accessibilityLabel === 'Airplane mode' &&
        node.props.accessibilityRole === 'switch' &&
        typeof node.props.onPress === 'function',
    );
    const control = renderer!.root.findByProps({ mockComponent: 'switch-control' });
    const interactionShield = renderer!.root.find(
      (node) =>
        node.type === View &&
        node.props.accessible === false &&
        node.props.pointerEvents === 'none' &&
        node.props.mockComponent === undefined,
    );

    expect(pressOwner.props).toMatchObject({
      accessibilityState: { checked: true, disabled: false },
      disabled: false,
      hitSlop: 14,
      testID: 'airplane-mode',
    });
    expect(interactionShield.props.accessible).toBe(false);
    expect(control.props).toMatchObject({
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
      pointerEvents: 'none',
      testID: 'airplane-mode-indicator',
      value: true,
    });
    expect(control.props.onValueChange).toBeUndefined();

    act(() => pressOwner.props.onPress({ stopPropagation }));

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith(false);
  });

  test('pulses the glass lens on controlled value toggle and disables it under reduced transparency or recycling', () => {
    act(() => {
      renderer = create(<FallbackSwitchControl testID="lens-switch" value={false} />);
    });
    expect(renderer!.root.findAllByType('GlassLens' as never)).toHaveLength(0);

    // Controlled toggle activates the lens pulse even when rendered presentationally without onValueChange.
    act(() => renderer!.update(<FallbackSwitchControl testID="lens-switch" value />));
    expect(renderer!.root.findAllByType('GlassLens' as never)).toHaveLength(1);

    // Recycling key change resets without keeping a lens mounted.
    act(() =>
      renderer!.update(
        <FallbackSwitchControl recyclingKey="row-a" testID="lens-switch" value={false} />,
      ),
    );
    act(() =>
      renderer!.update(<FallbackSwitchControl recyclingKey="row-b" testID="lens-switch" value />),
    );

    mockReducedTransparency = true;
    act(() =>
      renderer!.update(
        <FallbackSwitchControl recyclingKey="row-b" testID="lens-switch" value={false} />,
      ),
    );
    expect(renderer!.root.findAllByType('GlassLens' as never)).toHaveLength(0);
  });
});
