import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import {
  createRef,
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  type ComponentProps,
  type ComponentType,
} from 'react';
import {
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type ScrollViewProps,
} from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

// Jest resolves package exports without the "react-native" condition and selects the DOM web
// build; load the real React Native entry so this suite tests the mobile runtime directly.
jest.mock('@legendapp/list/react-native', () =>
  jest.requireActual('../../../../../../node_modules/@legendapp/list/react-native.js'),
);

type MockItem = {
  id: string;
  label: string;
};

// `@legendapp/list` ships `anchoredEndSpace` in its runtime and `keyboard.d.ts`, but omits it
// from `LegendListPropsOverrides` in `react-native.d.ts`.
type RuntimeLegendListProps = ComponentProps<typeof LegendList<MockItem>> & {
  anchoredEndSpace?: { anchorIndex: number };
};

const RuntimeLegendList = LegendList as ComponentType<RuntimeLegendListProps>;

type CapturedScrollProps = Pick<
  ScrollViewProps,
  'onLayout' | 'onScrollBeginDrag' | 'onMomentumScrollEnd'
>;

const createDragEvent = (y: number): NativeSyntheticEvent<NativeScrollEvent> =>
  ({
    nativeEvent: {
      contentInset: { bottom: 0, left: 0, right: 0, top: 0 },
      contentOffset: { x: 0, y },
      contentSize: { height: 1400, width: 400 },
      layoutMeasurement: { height: 600, width: 400 },
      zoomScale: 1,
    },
  }) as unknown as NativeSyntheticEvent<NativeScrollEvent>;

const buildItems = (count: number): MockItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `msg-${index}`,
    label: `Message ${index}`,
  }));

describe('LegendList user-drag scroll cancellation patch', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function mountRealLegendList(options?: {
    anchoredToEnd?: boolean;
    onScrollBeginDrag?: () => void;
    initialCount?: number;
  }) {
    const listRef = createRef<LegendListRef>();
    const scrollToSpy = jest.fn();
    let latestScrollProps: CapturedScrollProps = {};

    const MockScrollView = forwardRef<ScrollView, ScrollViewProps>(
      function MockScrollView(scrollProps, forwardedRef) {
        useLayoutEffect(() => {
          latestScrollProps = {
            onLayout: scrollProps.onLayout,
            onScrollBeginDrag: scrollProps.onScrollBeginDrag,
            onMomentumScrollEnd: scrollProps.onMomentumScrollEnd,
          };
        });
        useImperativeHandle(
          forwardedRef,
          () =>
            ({
              flashScrollIndicators: jest.fn(),
              getScrollResponder: jest.fn(),
              getScrollableNode: jest.fn(),
              measure: (cb: (x: number, y: number, width: number, height: number) => void) => {
                cb(0, 0, 400, 600);
              },
              scrollTo: scrollToSpy,
              scrollToEnd: jest.fn(),
            }) as unknown as ScrollView,
          [],
        );
        return <View testID="mock-scroll-view">{scrollProps.children}</View>;
      },
    );

    const renderTree = (items: MockItem[], anchored: boolean) => (
      <RuntimeLegendList
        ref={listRef}
        data={items}
        estimatedItemSize={120}
        keyExtractor={(item) => item.id}
        recycleItems={false}
        renderItem={({ item }) => <Text>{item.label}</Text>}
        renderScrollComponent={(scrollProps) => <MockScrollView {...scrollProps} />}
        onScrollBeginDrag={options?.onScrollBeginDrag}
        anchoredEndSpace={anchored ? { anchorIndex: Math.max(0, items.length - 1) } : undefined}
      />
    );

    const items = buildItems(options?.initialCount ?? 12);
    const anchored = options?.anchoredToEnd ?? false;
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(renderTree(items, anchored));
    });

    act(() => {
      latestScrollProps.onLayout?.({
        nativeEvent: { layout: { height: 600, width: 400, x: 0, y: 0 } },
      } as Parameters<NonNullable<ScrollViewProps['onLayout']>>[0]);
      jest.runOnlyPendingTimers();
    });
    scrollToSpy.mockClear();

    return {
      listRef,
      scrollToSpy,
      getScrollProps: () => latestScrollProps,
      updateItems: (nextItems: MockItem[], nextAnchored = anchored) => {
        act(() => {
          renderer.update(renderTree(nextItems, nextAnchored));
        });
      },
      unmount: () => {
        act(() => {
          renderer.unmount();
        });
      },
    };
  }

  test('cancels a queued scrollToEnd pending commit when user begins dragging and resolves promise', async () => {
    const onUserDrag = jest.fn();
    const { listRef, scrollToSpy, getScrollProps, unmount } = mountRealLegendList({
      onScrollBeginDrag: onUserDrag,
    });

    let settled = false;
    let scrollPromise!: Promise<void>;

    act(() => {
      scrollPromise = listRef.current!.scrollToEnd({ animated: false }).then(() => {
        settled = true;
      });
      // Drag begins in the same frame before LegendList commits runPendingScrollToEnd.
      getScrollProps().onScrollBeginDrag?.(createDragEvent(500));
    });

    expect(onUserDrag).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).not.toHaveBeenCalled();

    await act(async () => {
      jest.runAllTimers();
      await scrollPromise;
    });

    expect(settled).toBe(true);
    expect(scrollToSpy).not.toHaveBeenCalled();
    unmount();
  });

  test('cancels a post-commit runWhenReady scrollToEnd when user drags before item sizes settle', async () => {
    const onUserDrag = jest.fn();
    const { listRef, scrollToSpy, getScrollProps, updateItems, unmount } = mountRealLegendList({
      anchoredToEnd: true,
      initialCount: 12,
      onScrollBeginDrag: onUserDrag,
    });

    let settled = false;
    let scrollPromise!: Promise<void>;

    // Append an unmeasured item with anchoredEndSpace so runPendingScrollToEnd commits into runWhenReady.
    updateItems(buildItems(13), true);
    act(() => {
      scrollPromise = listRef.current!.scrollToEnd({ animated: false }).then(() => {
        settled = true;
      });
    });

    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(settled).toBe(false);

    act(() => {
      getScrollProps().onScrollBeginDrag?.(createDragEvent(620));
    });

    await act(async () => {
      jest.advanceTimersByTime(1000);
      await scrollPromise;
    });

    expect(onUserDrag).toHaveBeenCalledTimes(1);
    expect(settled).toBe(true);
    expect(scrollToSpy).not.toHaveBeenCalled();
    unmount();
  });

  test('cancels an in-flight animated scrollToEnd and resolves its promise on user drag', async () => {
    const onUserDrag = jest.fn();
    const { listRef, scrollToSpy, getScrollProps, unmount } = mountRealLegendList({
      onScrollBeginDrag: onUserDrag,
    });

    let settled = false;
    let scrollPromise!: Promise<void>;

    act(() => {
      scrollPromise = listRef.current!.scrollToEnd({ animated: true }).then(() => {
        settled = true;
      });
    });

    act(() => {
      jest.runOnlyPendingTimers();
    });

    const dispatchCallsBeforeDrag = scrollToSpy.mock.calls.length;
    expect(dispatchCallsBeforeDrag).toBeGreaterThanOrEqual(1);
    expect(settled).toBe(false);

    act(() => {
      getScrollProps().onScrollBeginDrag?.(createDragEvent(600));
    });

    await act(async () => {
      jest.advanceTimersByTime(2000);
      await scrollPromise;
    });

    expect(onUserDrag).toHaveBeenCalledTimes(1);
    expect(settled).toBe(true);
    expect(scrollToSpy).toHaveBeenCalledTimes(dispatchCallsBeforeDrag);
    unmount();
  });

  test('still executes scrollToEnd when the user does not drag', async () => {
    const { listRef, scrollToSpy, unmount } = mountRealLegendList();

    let settled = false;
    let scrollPromise!: Promise<void>;

    act(() => {
      scrollPromise = listRef.current!.scrollToEnd({ animated: false }).then(() => {
        settled = true;
      });
    });

    await act(async () => {
      jest.runAllTimers();
      await scrollPromise;
    });

    expect(scrollToSpy).toHaveBeenCalled();
    expect(settled).toBe(true);
    unmount();
  });
});
