import { spring } from '@cherrystudio/ui/motion';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ActionIconMorph } from '../ActionIconMorph';

let mockReducedMotion = false;
const mockSpring = jest.fn((target: number, _config: object) => target);

jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...values: (string | undefined)[]) => values.filter(Boolean).join(' '),
}));

jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  const { Easing, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing,
    ReduceMotion: { System: 'system' },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: (read: () => object) => read(),
    useReducedMotion: () => mockReducedMotion,
    useSharedValue: (initial: number) =>
      useState(() => {
        let value = initial;
        return {
          get: () => value,
          set: (next: number) => {
            value = next;
          },
        };
      })[0],
    withSpring: (target: number, config: object) => mockSpring(target, config),
  };
});

describe('ActionIconMorph', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockReducedMotion = false;
    mockSpring.mockClear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function renderIcon(iconKey: string) {
    const icon = (
      <ActionIconMorph className="size-4" iconKey={iconKey}>
        <Text>{iconKey}</Text>
      </ActionIconMorph>
    );
    act(() => {
      if (renderer) renderer.update(icon);
      else renderer = create(icon);
    });
    return renderer!.root.findByType('View' as never);
  }

  test('mounts settled and springs only when the icon key changes', () => {
    const initial = renderIcon('copy');
    expect(initial.props.className).toBe('items-center justify-center size-4');
    expect(initial.props.style).toEqual({ opacity: 1, transform: [{ scale: 1 }] });
    expect(mockSpring).not.toHaveBeenCalled();

    const copied = renderIcon('copied');
    expect(copied).not.toBe(initial);
    expect(copied.props.style).toEqual({ opacity: 0, transform: [{ scale: 0.85 }] });
    expect(copied.findByType(Text).props.children).toBe('copied');
    expect(mockSpring).toHaveBeenCalledWith(1, { ...spring.morph, reduceMotion: 'system' });

    const settled = renderIcon('copied');
    expect(settled).toBe(copied);
    expect(settled.props.style).toEqual({ opacity: 1, transform: [{ scale: 1 }] });
    expect(mockSpring).toHaveBeenCalledTimes(1);
    expect(renderIcon('copy').findByType(Text).props.children).toBe('copy');
    expect(mockSpring).toHaveBeenCalledTimes(2);
  });

  test('swaps directly to the settled icon with reduced motion', () => {
    mockReducedMotion = true;
    renderIcon('copy');
    const copied = renderIcon('copied');
    expect(copied.findByType(Text).props.children).toBe('copied');
    expect(copied.props.style).toEqual({ opacity: 1, transform: [{ scale: 1 }] });
    expect(mockSpring).not.toHaveBeenCalled();
  });
});
