import { View } from 'react-native';
import { withSpring } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { spring } from '../../../motion';
import { SelectionIndicator } from '../selection-indicator';

let mockReducedMotion = false;

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => 'bezier' },
    useAnimatedStyle: (read: () => object) => read(),
    useReducedMotion: () => mockReducedMotion,
    useSharedValue: (initial: number) => {
      const value = React.useRef(initial);
      return { get: () => value.current, set: (next: number) => (value.current = next) };
    },
    withSpring: jest.fn((target: number) => target),
  };
});

jest.mock('heroui-native/utils', () => {
  const { twMerge } = require('tailwind-merge');

  return {
    cn: (...values: unknown[]) => twMerge(values.filter(Boolean).join(' ')),
  };
});

jest.mock('@cherrystudio/app-icons/icons/check', () => {
  const React = require('react');
  const { View } = require('react-native');
  return function MockCheckIcon(props: object) {
    return React.createElement(View, { ...props, testID: 'selection-check' });
  };
});

describe('SelectionIndicator', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockReducedMotion = false;
    jest.clearAllMocks();
  });

  const markStyle = () =>
    renderer!.root.find((node) => node.type === View && node.props.style?.transform).props.style;

  test('renders selected feedback as a decorative child of its parent control', () => {
    act(() => {
      renderer = create(<SelectionIndicator selected testID="indicator" />);
    });

    const indicator = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'indicator',
    );

    expect(indicator.props.accessibilityElementsHidden).toBe(true);
    expect(indicator.props.importantForAccessibility).toBe('no');
    expect(indicator.props.className).toContain('bg-foreground');
    expect(renderer!.root.findByProps({ testID: 'selection-check' })).toBeDefined();
    expect(markStyle()).toEqual({ opacity: 1, transform: [{ scale: 1 }] });
    expect(withSpring).not.toHaveBeenCalled();
  });

  test('supports unselected overlay contrast and disabled feedback', () => {
    act(() => {
      renderer = create(<SelectionIndicator disabled selected={false} variant="overlay" />);
    });

    const indicator = renderer!.root.find(
      (node) => node.type === View && typeof node.props.className === 'string',
    );

    expect(indicator.props.className).toContain('border-2 border-border-strong');
    expect(indicator.props.className).toContain('bg-constant-black/30');
    expect(indicator.props.className).toContain('opacity-40');
    expect(markStyle()).toEqual({ opacity: 0, transform: [{ scale: 0.75 }] });
  });

  test('retains the mark so it can animate selection and deselection in place', () => {
    act(() => {
      renderer = create(<SelectionIndicator selected={false} />);
    });
    const check = renderer!.root.findByProps({ testID: 'selection-check' });

    act(() => renderer!.update(<SelectionIndicator selected />));
    expect(withSpring).toHaveBeenLastCalledWith(1, spring.morph);
    expect(renderer!.root.findByProps({ testID: 'selection-check' })).toBe(check);

    act(() => renderer!.update(<SelectionIndicator selected={false} />));
    expect(withSpring).toHaveBeenLastCalledWith(0, spring.morph);
    expect(renderer!.root.findByProps({ testID: 'selection-check' })).toBe(check);
  });

  test('updates the mark instantly with reduced motion', () => {
    mockReducedMotion = true;
    act(() => {
      renderer = create(<SelectionIndicator selected={false} />);
    });
    act(() => renderer!.update(<SelectionIndicator selected />));
    act(() => renderer!.update(<SelectionIndicator selected />));
    expect(markStyle()).toEqual({ opacity: 1, transform: [{ scale: 1 }] });
    expect(withSpring).not.toHaveBeenCalled();
  });

  test('marks a radio with a dot and a checkbox with a square check', () => {
    const indicatorClass = (testID: string) =>
      renderer!.root.find((node) => node.type === View && node.props.testID === testID).props
        .className as string;

    act(() => {
      renderer = create(<SelectionIndicator control="radio" selected testID="radio" />);
    });
    expect(renderer!.root.findAllByProps({ testID: 'selection-check' })).toHaveLength(0);
    expect(indicatorClass('radio')).toContain('rounded-full');

    act(() => {
      renderer!.update(<SelectionIndicator control="checkbox" selected testID="checkbox" />);
    });
    expect(renderer!.root.findByProps({ testID: 'selection-check' })).toBeDefined();
    expect(indicatorClass('checkbox')).toContain('rounded-md');
  });
});
