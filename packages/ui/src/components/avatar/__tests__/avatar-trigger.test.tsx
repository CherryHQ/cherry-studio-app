import type { ReactNode } from 'react';
import { Platform, Text } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { AvatarTrigger } from '../avatar-trigger';

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

jest.mock('react-native-gesture-handler', () => {
  const React = jest.requireActual('react');
  return {
    GestureDetector: ({ children, gesture }: { children?: ReactNode; gesture: unknown }) =>
      React.createElement('GestureDetectorMock', { gesture }, children),
    Pressable: 'GesturePressable',
    useTapGesture: (config: unknown) => config,
  };
});

jest.mock('@ui/components/surface', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Surface: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement(View, props, children),
  };
});

function findActionTrigger(root: ReactTestInstance) {
  return root.find(
    (node) =>
      node.props.accessibilityRole === 'button' &&
      node.props.testID === 'sign-in' &&
      typeof node.props.onPress === 'function',
  );
}

describe('AvatarTrigger.Action', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  it('wraps the RN Pressable in a disabled Android gesture barrier while preserving accessibility and press states', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const onPress = jest.fn();

    act(() => {
      renderer = create(
        <AvatarTrigger.Action accessibilityLabel="Sign in" onPress={onPress} testID="sign-in">
          <Text>A</Text>
        </AvatarTrigger.Action>,
      );
    });

    const detector = renderer!.root.findByType('GestureDetectorMock' as never);
    expect(detector.props.gesture).toEqual({ disableReanimated: true, enabled: false });

    const pressable = findActionTrigger(detector);
    expect(pressable.props).toMatchObject({
      accessibilityLabel: 'Sign in',
      accessibilityRole: 'button',
      accessibilityState: { disabled: false },
      className: 'active:opacity-60 disabled:opacity-40',
      disabled: false,
      testID: 'sign-in',
    });

    act(() => pressable.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.update(
        <AvatarTrigger.Action
          accessibilityLabel="Sign in"
          disabled
          onPress={onPress}
          testID="sign-in"
        >
          <Text>A</Text>
        </AvatarTrigger.Action>,
      );
    });

    expect(findActionTrigger(renderer!.root).props.disabled).toBe(true);
    expect(renderer!.root.findByType('GestureDetectorMock' as never).props.gesture).toEqual({
      disableReanimated: true,
      enabled: false,
    });
  });

  it('keeps iOS on plain RN Pressable without mounting an Android gesture barrier', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');

    act(() => {
      renderer = create(
        <AvatarTrigger.Action accessibilityLabel="Sign in" onPress={jest.fn()} testID="sign-in">
          <Text>A</Text>
        </AvatarTrigger.Action>,
      );
    });

    expect(renderer!.root.findAllByType('GestureDetectorMock' as never)).toHaveLength(0);
    expect(findActionTrigger(renderer!.root).props.testID).toBe('sign-in');
  });
});
