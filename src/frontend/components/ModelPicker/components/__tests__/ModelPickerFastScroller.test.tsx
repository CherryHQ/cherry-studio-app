import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { Provider } from '@/shared/data/types/provider';

import type { ModelPickerFastScrollAnchor } from '../../utils/modelPickerFastScroll';
import { ModelPickerFastScroller } from '../ModelPickerFastScroller';

type TapHandlers = {
  onBegin?: (event: { y: number }) => void;
  onEnd?: (event: object, success: boolean) => void;
};
type ScrollHandlers = {
  onScroll: (event: { contentOffset: { y: number } }) => void;
  onBeginDrag: () => void;
  onEndDrag: () => void;
  onMomentumBegin: () => void;
  onMomentumEnd: () => void;
};

let mockTapHandlers: TapHandlers;
let mockHoldHandlers: { onFinalize?: () => void };
let mockPreviewDragHandlers: {
  onStart?: () => void;
  onUpdate?: (event: { y: number }) => void;
  onEnd?: (event: object, success: boolean) => void;
  onFinalize?: () => void;
};
let mockNativeScrollHandlers: { onFinalize?: (event: object, success: boolean) => void };
let mockScrollHandlers: ScrollHandlers;
const mockSelectionHaptic = jest.fn();

jest.mock('@/frontend/components/Avatar', () => ({ ProviderAvatar: () => null }));
jest.mock('../ModelPickerBackdrop', () => ({ ModelPickerBackdrop: () => null }));
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { selection: () => mockSelectionHaptic() },
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-gesture-handler', () => {
  const chain = (handlers: object = {}) => {
    const gesture: object = new Proxy(
      {},
      {
        get: (_target, name: string) => (value: unknown) => {
          if (name.startsWith('on')) Object.assign(handlers, { [name]: value });
          return gesture;
        },
      },
    );
    return gesture;
  };
  return {
    Gesture: {
      Native: () => {
        mockNativeScrollHandlers = {};
        return chain(mockNativeScrollHandlers);
      },
      LongPress: () => {
        mockHoldHandlers = {};
        return chain(mockHoldHandlers);
      },
      Pan: () => {
        mockPreviewDragHandlers = {};
        return chain(mockPreviewDragHandlers);
      },
      Tap: () => {
        mockTapHandlers = {};
        return chain(mockTapHandlers);
      },
      Simultaneous: (...gestures: object[]) => gestures,
    },
    GestureDetector: ({ children }: { children: ReactNode }) => children,
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));
let mockWithTimingCalls: { target: number; config?: object }[] = [];

jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  const { ScrollView, View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { ScrollView, View },
    Easing: { bezier: jest.fn(), linear: jest.fn() },
    ReduceMotion: { System: 'system' },
    useAnimatedStyle: (read: () => object) => read(),
    useReducedMotion: () => false,
    useSharedValue: (initial: unknown) => {
      const ref = useRef(initial);
      const shared = useRef({
        get: () => ref.current,
        set: (value: unknown) => {
          ref.current = value;
        },
      });
      return shared.current;
    },
    withTiming: (target: number, config?: object, callback?: (finished: boolean) => void) => {
      mockWithTimingCalls.push({ target, config });
      if (target === 0) callback?.(true);
      return target;
    },
    useAnimatedScrollHandler: (handlers: ScrollHandlers) => {
      mockScrollHandlers = handlers;
      return () => undefined;
    },
  };
});

const anchors: ModelPickerFastScrollAnchor[] = Array.from({ length: 20 }, (_, index) => ({
  key: `provider-${index}`,
  label: `Provider ${index + 1}`,
  listIndex: index * 2,
  provider: { id: `provider-${index}`, name: `Provider ${index + 1}` } as Provider,
}));

describe('ModelPickerFastScroller interactions', () => {
  let renderer: ReactTestRenderer;
  let onNavigate: jest.Mock;
  const preview = () =>
    renderer.root.findAll(
      (node) => node.type === View && node.props.testID === 'model-picker-provider-preview',
    );
  const beginTap = (y = 32) => act(() => mockTapHandlers.onBegin?.({ y }));
  const finishTap = (success = true) =>
    act(() => {
      mockHoldHandlers.onFinalize?.();
      mockTapHandlers.onEnd?.({}, success);
    });

  beforeEach(() => {
    mockWithTimingCalls = [];
    mockSelectionHaptic.mockClear();
    onNavigate = jest.fn();
    act(() => {
      renderer = create(
        <ModelPickerFastScroller
          activeIndex={0}
          anchors={anchors}
          blurTarget={{ current: null }}
          onNavigate={onNavigate}
        />,
      );
    });
    act(() => {
      const rail = renderer.root.find(
        (node) => node.type === View && node.props.testID === 'model-picker-fast-scroller',
      );
      rail.props.onLayout({ nativeEvent: { layout: { height: 200 } } });
    });
  });
  afterEach(() => act(() => renderer.unmount()));

  test('previews on press and navigates only after a completed release', () => {
    beginTap(80);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(preview()).toHaveLength(1);
    expect(preview()[0]!.findByProps({ children: 'Provider 2' })).toBeDefined();

    finishTap();
    expect(onNavigate).toHaveBeenCalledWith(1);
    expect(preview()).toHaveLength(0);
  });

  test('centers the first preview before measurement and reuses the measured height on the next press', () => {
    beginTap(80);
    const firstPreview = preview()[0]!;
    expect(firstPreview.props.entering).toBeUndefined();
    expect(firstPreview.props.exiting).toBeUndefined();
    expect(mockWithTimingCalls).toContainEqual({
      target: 1,
      config: { duration: 120, reduceMotion: 'system' },
    });
    expect(StyleSheet.flatten(firstPreview.props.style).top).toBe(7);
    act(() => firstPreview.props.onLayout({ nativeEvent: { layout: { height: 146 } } }));
    expect(StyleSheet.flatten(preview()[0]!.props.style).top).toBe(7);

    act(() => firstPreview.props.onLayout({ nativeEvent: { layout: { height: 150 } } }));
    finishTap(false);
    expect(mockWithTimingCalls).toContainEqual({
      target: 0,
      config: { duration: 120, reduceMotion: 'system' },
    });
    beginTap(80);
    expect(StyleSheet.flatten(preview()[0]!.props.style).top).toBe(5);
  });

  test('uses the current native scroll offset to resolve the pressed provider', () => {
    act(() => mockScrollHandlers.onScroll({ contentOffset: { y: 432 } }));
    beginTap();
    finishTap();
    expect(onNavigate).toHaveBeenCalledWith(9);
  });

  test('previews providers with haptic ticks across boundaries and navigates on drag release', () => {
    act(() => mockScrollHandlers.onScroll({ contentOffset: { y: 432 } }));
    beginTap();
    expect(preview()[0]!.findByProps({ children: 'Provider 10' })).toBeDefined();
    expect(mockSelectionHaptic).not.toHaveBeenCalled();

    act(() => {
      mockPreviewDragHandlers.onStart?.();
      mockPreviewDragHandlers.onUpdate?.({ y: 80 });
    });
    expect(preview()[0]!.findByProps({ children: 'Provider 11' })).toBeDefined();
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);

    // Staying within the same provider should not re-fire haptics.
    act(() => mockPreviewDragHandlers.onUpdate?.({ y: 84 }));
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);

    // Crossing back to Provider 10 ticks once more.
    act(() => mockPreviewDragHandlers.onUpdate?.({ y: 32 }));
    expect(preview()[0]!.findByProps({ children: 'Provider 10' })).toBeDefined();
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(2);

    // Releasing navigates to the previewed provider even if hold finalizes before pan ends.
    act(() => {
      mockHoldHandlers.onFinalize?.();
      mockPreviewDragHandlers.onEnd?.({}, true);
      mockPreviewDragHandlers.onFinalize?.();
    });
    expect(preview()).toHaveLength(0);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith(9);
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(2);
  });

  test('releasing a held drag within the same provider navigates with a selection haptic', () => {
    beginTap(60);
    act(() => {
      mockPreviewDragHandlers.onStart?.();
      mockPreviewDragHandlers.onUpdate?.({ y: 92 });
    });
    expect(preview()[0]!.findByProps({ children: 'Provider 2' })).toBeDefined();
    expect(mockSelectionHaptic).not.toHaveBeenCalled();

    act(() => {
      mockHoldHandlers.onFinalize?.();
      mockPreviewDragHandlers.onEnd?.({}, true);
      mockPreviewDragHandlers.onFinalize?.();
    });
    expect(preview()).toHaveLength(0);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith(1);
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);
  });

  test('cancelling a held drag clears the preview without navigating', () => {
    beginTap(32);
    act(() => {
      mockPreviewDragHandlers.onStart?.();
      mockPreviewDragHandlers.onUpdate?.({ y: 80 });
    });
    expect(preview()[0]!.findByProps({ children: 'Provider 2' })).toBeDefined();

    act(() => {
      mockHoldHandlers.onFinalize?.();
      mockPreviewDragHandlers.onEnd?.({}, false);
      mockPreviewDragHandlers.onFinalize?.();
    });
    expect(preview()).toHaveLength(0);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  test('scrolling cancels the preview and pending navigation without disabling the next tap', () => {
    beginTap();
    act(() => mockScrollHandlers.onBeginDrag());
    expect(preview()).toHaveLength(0);
    act(() => mockScrollHandlers.onEndDrag());
    finishTap();
    expect(onNavigate).not.toHaveBeenCalled();

    beginTap();
    finishTap();
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith(0);
  });

  test('a cancelled touch clears the preview without navigating', () => {
    beginTap();
    finishTap(false);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(preview()).toHaveLength(0);
  });

  test('a native scroll cancellation without an end-drag event allows the next tap', () => {
    beginTap();
    act(() => {
      mockScrollHandlers.onBeginDrag();
      mockNativeScrollHandlers.onFinalize?.({}, false);
    });
    finishTap(false);
    expect(onNavigate).not.toHaveBeenCalled();

    beginTap(80);
    expect(preview()[0]!.findByProps({ children: 'Provider 2' })).toBeDefined();
    finishTap();
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith(1);
  });

  test('a touch that stops momentum does not navigate even after momentum ends', () => {
    act(() => mockScrollHandlers.onMomentumBegin());
    beginTap();
    expect(preview()).toHaveLength(0);
    act(() => mockScrollHandlers.onMomentumEnd());
    finishTap();
    expect(onNavigate).not.toHaveBeenCalled();

    beginTap();
    finishTap();
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});
