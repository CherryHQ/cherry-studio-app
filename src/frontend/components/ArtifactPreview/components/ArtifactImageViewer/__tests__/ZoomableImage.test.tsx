import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useImageZoom } from '@/frontend/hooks/useImageZoom';

import { ZoomableImage } from '../ZoomableImage';

jest.mock('@cherrystudio/ui/components', () => ({ Image: () => null }));

jest.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: jest.fn(() => ({
      enabled: jest.fn().mockReturnThis(),
      maxPointers: jest.fn().mockReturnThis(),
      onStart: jest.fn().mockReturnThis(),
      onUpdate: jest.fn().mockReturnThis(),
      onEnd: jest.fn().mockReturnThis(),
    })),
    Race: (...gestures: unknown[]) => gestures,
    Simultaneous: (...gestures: unknown[]) => gestures,
  },
  GestureDetector: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: ({ children }: { children: ReactNode }) => children },
}));

jest.mock('@/frontend/hooks/useImageZoom', () => ({
  useImageZoom: jest.fn(() => ({
    animatedStyle: {},
    beginPan: jest.fn(),
    doubleTap: { kind: 'doubleTap' },
    panBy: jest.fn(),
    pinch: { kind: 'pinch' },
    settlePan: jest.fn(),
  })),
}));

describe('ZoomableImage', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.clearAllMocks();
  });

  it.each([
    { bottomBalanceInset: 60, contentHeight: 340 },
    { bottomBalanceInset: undefined, contentHeight: 400 },
    { bottomBalanceInset: -20, contentHeight: 400 },
    { bottomBalanceInset: 450, contentHeight: 1 },
  ])(
    'keeps the full gesture area and uses a content height of $contentHeight for inset $bottomBalanceInset',
    ({ bottomBalanceInset, contentHeight }) => {
      act(() => {
        renderer = create(
          <ZoomableImage
            accessibilityLabel="Preview"
            bottomBalanceInset={bottomBalanceInset}
            height={400}
            uri="file:///image.png"
            width={300}
          />,
        );
      });

      const detector = renderer!.root.findByType(GestureDetector);
      const hitView = detector.findByType(View);
      const contentView = hitView.findByType(Animated.View);

      expect(detector.children[0]).toBe(hitView);
      expect(StyleSheet.flatten(hitView.props.style)).toEqual({ height: 400, width: 300 });
      expect(StyleSheet.flatten(contentView.props.style)).toEqual({
        height: contentHeight,
        width: 300,
      });

      expect(useImageZoom).toHaveBeenLastCalledWith(
        expect.objectContaining({ height: contentHeight, width: 300 }),
      );
      const { doubleTap, pinch } = jest.mocked(useImageZoom).mock.results[0]!.value;
      const pan = jest.mocked(Gesture.Pan).mock.results[0]!.value;
      expect(detector.props.gesture).toEqual([doubleTap, [pinch, pan]]);
    },
  );
});
