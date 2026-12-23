import { type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { haptics } from '../../../haptics';
import { IndexRail } from '../index-rail';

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
let mockPreviewDragHandlers: { onStart?: () => void; onUpdate?: (event: { y: number }) => void };
let mockNativeScrollHandlers: { onFinalize?: (event: object, success: boolean) => void };
let mockScrollHandlers: ScrollHandlers;

let mockGlassCapabilities = {
  canUseGlassMaterial: false,
  reducedTransparency: false,
  supportsAndroidGpuMaterial: false,
  supportsLiquidGlass: false,
};
let mockBackdropId: string | undefined;
let mockTimingReturnValue: number | undefined;
let mockDeferHide = false;
let mockPendingHideCallback: ((finished: boolean) => void) | undefined;

jest.mock('../index-backdrop', () => ({
  IndexBackdrop: ({ children }: { children?: ReactNode }) => children ?? null,
}));
jest.mock('../../../materials/use-glass-capabilities', () => ({
  useGlassCapabilities: () => mockGlassCapabilities,
}));
jest.mock('../../../utils/liquid-backdrop-context', () => ({
  useLiquidBackdropId: () => mockBackdropId,
}));
jest.mock('../../../haptics', () => ({ haptics: { selection: jest.fn() } }));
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

jest.mock('../../../motion-preferences', () => ({ useLiveReducedMotion: () => false }));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  const { ScrollView, View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { ScrollView, View },
    Easing: { bezier: jest.fn(), linear: jest.fn() },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (read: () => object) => read(),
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
      if (target === 0) {
        if (mockDeferHide) {
          mockPendingHideCallback = callback;
        } else {
          callback?.(true);
        }
      }
      return mockTimingReturnValue ?? target;
    },
    useAnimatedScrollHandler: (handlers: ScrollHandlers) => {
      mockScrollHandlers = handlers;
      return () => undefined;
    },
  };
});

const anchors = Array.from({ length: 20 }, (_, index) => ({
  key: `group-${index}`,
  label: `Group ${index + 1}`,
}));

describe('IndexRail interactions', () => {
  let renderer: ReactTestRenderer;
  let onNavigate: jest.Mock;
  const preview = () =>
    renderer.root.findAll((node) => node.type === View && node.props.testID === 'index-preview');
  const beginTap = (y = 32) => act(() => mockTapHandlers.onBegin?.({ y }));
  const finishTap = (success = true) =>
    act(() => {
      mockHoldHandlers.onFinalize?.();
      mockTapHandlers.onEnd?.({}, success);
    });

  const mountRail = () => {
    act(() => {
      renderer = create(
        <IndexRail
          accessibilityLabel="Groups"
          accessibilityHint="Navigate between groups"
          accessibilityValueText={(anchor) => anchor.label}
          renderIcon={() => null}
          testID="index-rail"
          previewTestID="index-preview"
          activeIndex={0}
          anchors={anchors}
          onNavigate={onNavigate}
        />,
      );
    });
    act(() => {
      const rail = renderer.root.find(
        (node) => node.type === View && node.props.testID === 'index-rail',
      );
      rail.props.onLayout({ nativeEvent: { layout: { height: 200 } } });
    });
  };

  beforeEach(() => {
    jest.mocked(haptics.selection).mockClear();
    mockWithTimingCalls = [];
    mockGlassCapabilities = {
      canUseGlassMaterial: false,
      reducedTransparency: false,
      supportsAndroidGpuMaterial: false,
      supportsLiquidGlass: false,
    };
    mockBackdropId = undefined;
    mockTimingReturnValue = undefined;
    mockDeferHide = false;
    mockPendingHideCallback = undefined;
    onNavigate = jest.fn();
    mountRail();
  });
  afterEach(() => {
    act(() => renderer.unmount());
    jest.restoreAllMocks();
  });

  test('previews on press and navigates only after a completed release', () => {
    beginTap(80);
    expect(haptics.selection).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(preview()).toHaveLength(1);
    expect(preview()[0]!.findByProps({ children: 'Group 2' })).toBeDefined();

    finishTap();
    expect(haptics.selection).toHaveBeenCalledTimes(1);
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
      config: { duration: 120, reduceMotion: 'never' },
    });
    expect(StyleSheet.flatten(firstPreview.props.style).top).toBe(7);
    act(() => firstPreview.props.onLayout({ nativeEvent: { layout: { height: 146 } } }));
    expect(StyleSheet.flatten(preview()[0]!.props.style).top).toBe(7);

    act(() => firstPreview.props.onLayout({ nativeEvent: { layout: { height: 150 } } }));
    finishTap(false);
    expect(mockWithTimingCalls).toContainEqual({
      target: 0,
      config: { duration: 120, reduceMotion: 'never' },
    });
    beginTap(80);
    expect(StyleSheet.flatten(preview()[0]!.props.style).top).toBe(5);
  });

  test('uses the current native scroll offset to resolve the pressed group', () => {
    act(() => mockScrollHandlers.onScroll({ contentOffset: { y: 432 } }));
    beginTap();
    finishTap();
    expect(onNavigate).toHaveBeenCalledWith(9);
  });

  test('previews groups as a held finger moves over the scrolled rail', () => {
    act(() => mockScrollHandlers.onScroll({ contentOffset: { y: 432 } }));
    beginTap();
    expect(preview()[0]!.findByProps({ children: 'Group 10' })).toBeDefined();

    act(() => {
      mockPreviewDragHandlers.onStart?.();
      mockPreviewDragHandlers.onUpdate?.({ y: 80 });
    });
    expect(preview()[0]!.findByProps({ children: 'Group 11' })).toBeDefined();

    act(() => mockPreviewDragHandlers.onUpdate?.({ y: 32 }));
    expect(preview()[0]!.findByProps({ children: 'Group 10' })).toBeDefined();

    finishTap();
    expect(preview()).toHaveLength(0);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  test('releasing a held drag within the same group does not navigate', () => {
    beginTap(60);
    act(() => {
      mockPreviewDragHandlers.onStart?.();
      mockPreviewDragHandlers.onUpdate?.({ y: 92 });
    });
    expect(preview()[0]!.findByProps({ children: 'Group 2' })).toBeDefined();

    finishTap();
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
    expect(preview()[0]!.findByProps({ children: 'Group 2' })).toBeDefined();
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

  test('keeps the preview glass container opaque while opening on iOS 26+ and fades it on close', () => {
    act(() => renderer.unmount());
    jest.replaceProperty(Platform, 'OS', 'ios');
    mockGlassCapabilities = {
      canUseGlassMaterial: true,
      reducedTransparency: false,
      supportsAndroidGpuMaterial: false,
      supportsLiquidGlass: true,
    };
    mockTimingReturnValue = 0;
    mockDeferHide = true;
    mountRail();

    beginTap(80);
    const openingPreview = preview()[0]!;
    const openingContent = openingPreview.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('min-h-36'),
    );
    expect(StyleSheet.flatten(openingPreview.props.style).opacity).toBe(1);
    expect(StyleSheet.flatten(openingContent.props.style).opacity).toBe(0);

    mockTimingReturnValue = 0.4;
    finishTap(false);
    // In this mock, useAnimatedStyle reads shared values during render (before useLayoutEffect runs).
    act(() => preview()[0]!.props.onLayout({ nativeEvent: { layout: { height: 150 } } }));
    const closingPreview = preview()[0]!;
    const closingContent = closingPreview.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('min-h-36'),
    );
    expect(StyleSheet.flatten(closingPreview.props.style).opacity).toBe(0.4);
    expect(StyleSheet.flatten(closingContent.props.style).opacity).toBe(1);

    act(() => mockPendingHideCallback?.(true));
    expect(preview()).toHaveLength(0);
  });

  test('omits artificial outer borders on rail and preview and skips Android shadow for GPU glass', () => {
    beginTap(80);
    const defaultRailBackdrop = renderer.root.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('inset-y-0 w-9'),
    );
    const defaultPreviewCard = preview()[0]!.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('w-38 rounded-3xl'),
    );
    expect(String(defaultRailBackdrop.props.className).split(/\s+/)).not.toContain('border');
    expect(String(defaultPreviewCard.props.className).split(/\s+/)).not.toContain('border');
    expect(defaultRailBackdrop.props.className).toContain('shadow-sm');
    expect(defaultPreviewCard.props.className).toContain('shadow-md');

    act(() => renderer.unmount());
    jest.replaceProperty(Platform, 'OS', 'android');
    mockGlassCapabilities = {
      canUseGlassMaterial: true,
      reducedTransparency: false,
      supportsAndroidGpuMaterial: true,
      supportsLiquidGlass: false,
    };
    mockBackdropId = 'picker-scope';
    mountRail();
    beginTap(80);

    const androidRailBackdrop = renderer.root.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('inset-y-0 w-9'),
    );
    const androidPreviewCard = preview()[0]!.find(
      (node) =>
        node.type === View &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('w-38 rounded-3xl'),
    );
    expect(String(androidRailBackdrop.props.className).split(/\s+/)).not.toContain('border');
    expect(String(androidPreviewCard.props.className).split(/\s+/)).not.toContain('border');
    expect(androidRailBackdrop.props.className).not.toContain('shadow-sm');
    expect(androidPreviewCard.props.className).not.toContain('shadow-md');
  });
});
