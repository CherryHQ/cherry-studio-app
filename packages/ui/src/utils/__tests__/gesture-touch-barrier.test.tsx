import type { ReactNode } from 'react';
import { Platform, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { GestureTouchBarrier } from '../gesture-touch-barrier';

const mockUseTapGesture = jest.fn((config: unknown) => ({ config, kind: 'tap' }));

jest.mock('react-native-gesture-handler', () => {
  const React = jest.requireActual('react');
  return {
    GestureDetector: ({ children, gesture }: { children?: ReactNode; gesture: unknown }) =>
      React.createElement('GestureDetectorMock', { gesture }, children),
    useTapGesture: (config: unknown) => mockUseTapGesture(config),
  };
});

describe('GestureTouchBarrier', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('passes children through unchanged off Android', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');

    act(() => {
      renderer = create(
        <GestureTouchBarrier>
          <View testID="content" />
        </GestureTouchBarrier>,
      );
    });

    expect(renderer!.root.findAllByType('GestureDetectorMock' as never)).toHaveLength(0);
    expect(mockUseTapGesture).not.toHaveBeenCalled();
    expect(
      renderer!.root.findAll((node) => node.type === View && node.props.testID === 'content'),
    ).toHaveLength(1);
  });

  it('wraps the child in a disabled non-Reanimated v3 NativeDetector on Android', () => {
    jest.replaceProperty(Platform, 'OS', 'android');

    act(() => {
      renderer = create(
        <GestureTouchBarrier>
          <View testID="content" />
        </GestureTouchBarrier>,
      );
    });

    const detector = renderer!.root.findByType('GestureDetectorMock' as never);
    expect(mockUseTapGesture).toHaveBeenCalledWith({ disableReanimated: true, enabled: false });
    expect(detector.props.gesture).toEqual({
      config: { disableReanimated: true, enabled: false },
      kind: 'tap',
    });
    expect(
      detector.findAll((node) => node.type === View && node.props.testID === 'content'),
    ).toHaveLength(1);
  });
});
