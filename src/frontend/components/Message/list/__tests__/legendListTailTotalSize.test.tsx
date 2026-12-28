import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import {
  createRef,
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  type ComponentProps,
} from 'react';
import * as ReactModule from 'react';
import * as ReactNativeModule from 'react-native';
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  ScrollViewProps,
} from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

const { Animated, Text, View } = ReactNativeModule;

// Jest resolves package exports without the "react-native" condition and selects the DOM web
// build; load the real React Native entry so this suite tests the mobile runtime directly.
jest.mock('@legendapp/list/react-native', () =>
  jest.requireActual('../../../../../../node_modules/@legendapp/list/react-native.js'),
);

type MockItem = {
  id: string;
  label: string;
  type: 'user' | 'assistant' | 'assistant-empty';
};

type CapturedScrollProps = Pick<ScrollViewProps, 'onLayout' | 'onScroll' | 'onScrollBeginDrag'>;

const VIEWPORT_HEIGHT = 600;
const ESTIMATED_ITEM_SIZE = 300;
const ITEM_COUNT = 18;

const buildItems = (count: number): MockItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `msg-${index}`,
    label: `Message ${index}`,
    type: index === count - 1 ? 'assistant-empty' : index % 2 === 0 ? 'assistant' : 'user',
  }));

const createScrollEvent = (
  y: number,
  contentHeight = 5400,
): NativeSyntheticEvent<NativeScrollEvent> =>
  ({
    nativeEvent: {
      contentInset: { bottom: 0, left: 0, right: 0, top: 0 },
      contentOffset: { x: 0, y },
      contentSize: { height: contentHeight, width: 400 },
      layoutMeasurement: { height: VIEWPORT_HEIGHT, width: 400 },
      zoomScale: 1,
    },
  }) as unknown as NativeSyntheticEvent<NativeScrollEvent>;

const createLayoutEvent = (height: number, width = 400, y = 0): LayoutChangeEvent =>
  ({
    nativeEvent: {
      layout: { height, width, x: 0, y },
    },
  }) as LayoutChangeEvent;

function findContainerOnLayout(renderer: ReactTestRenderer, id: string) {
  const leaf = renderer.root.findByProps({ testID: `item-${id}` });
  let node: ReactTestInstance | null = leaf.parent;
  while (node) {
    if (typeof node.props.onLayout === 'function') {
      return node.props.onLayout as (event: LayoutChangeEvent) => void;
    }
    node = node.parent;
  }
  throw new Error(`Could not find LegendList container onLayout for item ${id}`);
}

function findContainersLayerHeight(renderer: ReactTestRenderer): number {
  const scrollView = renderer.root.findByProps({ testID: 'mock-scroll-view' });
  const animatedViews = scrollView.findAllByType(Animated.View);
  for (const view of animatedViews) {
    const rawStyle = view.props.style;
    const flat = Array.isArray(rawStyle)
      ? Object.assign({}, ...rawStyle.filter(Boolean))
      : rawStyle;
    const height = flat?.height;
    if (height && typeof height === 'object' && '__getValue' in height) {
      return (
        height as ReactNativeModule.Animated.Value & { __getValue: () => number }
      ).__getValue();
    }
    if (typeof height === 'number') {
      return height;
    }
  }
  throw new Error('Could not find ContainersLayer Animated.View height');
}

describe('LegendList prefix-sum invariant (positions monotonicity and totalSize)', () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    jest.useRealTimers();
  });

  function mountList(itemCount = ITEM_COUNT) {
    const listRef = createRef<LegendListRef>();
    const scrollToSpy = jest.fn();
    let latestScrollProps: CapturedScrollProps = {};

    const MockScrollView = forwardRef<ScrollView, ScrollViewProps>(
      function MockScrollView(scrollProps, forwardedRef) {
        useLayoutEffect(() => {
          latestScrollProps = {
            onLayout: scrollProps.onLayout,
            onScroll: scrollProps.onScroll,
            onScrollBeginDrag: scrollProps.onScrollBeginDrag,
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
                cb(0, 0, 400, VIEWPORT_HEIGHT);
              },
              scrollTo: scrollToSpy,
              scrollToEnd: jest.fn(),
            }) as unknown as ScrollView,
          [],
        );
        return <View testID="mock-scroll-view">{scrollProps.children}</View>;
      },
    );

    const items = buildItems(itemCount);
    const props: ComponentProps<typeof LegendList<MockItem>> = {
      data: items,
      drawDistance: 80,
      estimatedItemSize: ESTIMATED_ITEM_SIZE,
      getItemType: (item) => item.type,
      keyExtractor: (item) => item.id,
      maintainVisibleContentPosition: { data: true },
      recycleItems: false,
      renderItem: ({ item }) => <Text testID={`item-${item.id}`}>{item.label}</Text>,
      renderScrollComponent: (scrollProps) => <MockScrollView {...scrollProps} />,
    };

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<LegendList<MockItem> ref={listRef} {...props} />);
    });

    act(() => {
      latestScrollProps.onLayout?.(createLayoutEvent(VIEWPORT_HEIGHT));
      jest.runOnlyPendingTimers();
    });
    scrollToSpy.mockClear();

    const scroll = (y: number, advanceMs = 0) => {
      act(() => {
        if (advanceMs > 0) jest.advanceTimersByTime(advanceMs);
        latestScrollProps.onScroll?.(
          createScrollEvent(y, listRef.current!.getState().contentLength),
        );
      });
    };

    const layoutItem = (id: string, height: number) => {
      act(() => {
        findContainerOnLayout(renderer, id)(createLayoutEvent(height));
      });
    };

    const hasMountedItem = (id: string) =>
      renderer.root.findAllByProps({ testID: `item-${id}` }).length > 0;

    let unmounted = false;
    const unmount = () => {
      if (unmounted) return;
      unmounted = true;
      act(() => {
        renderer.unmount();
      });
    };
    cleanups.push(unmount);

    return {
      listRef,
      scrollToSpy,
      renderer,
      scroll,
      layoutItem,
      hasMountedItem,
      getContainersLayerHeight: () => findContainersLayerHeight(renderer),
      unmount,
    };
  }

  function triggerDidBreakEarlyGrowthOnMsg2(
    harness: ReturnType<typeof mountList>,
    options?: { keepTailMounted?: boolean },
  ) {
    // Scroll near the bottom so the tail container (msg-17) is mounted and measured.
    // Shortening several bottom rows expands the container pool (just like short user/status
    // messages in a real chat), allowing msg-17 to stay mounted while scrolling up to msg-2.
    // Measure the initial viewport so didContainersLayout becomes true, matching real native layout.
    for (const id of ['msg-0', 'msg-1', 'msg-2', 'msg-3', 'msg-4']) {
      if (harness.hasMountedItem(id)) {
        harness.layoutItem(id, ESTIMATED_ITEM_SIZE);
      }
    }
    const maxBottom = ITEM_COUNT * ESTIMATED_ITEM_SIZE - VIEWPORT_HEIGHT;
    harness.scroll(maxBottom, 50);
    expect(harness.hasMountedItem('msg-17')).toBe(true);
    // Measure the visible rows at the bottom so LegendList marks didContainersLayout = true
    // (on a real device every mounted container reports layout immediately).
    if (options?.keepTailMounted) {
      for (const id of ['msg-14', 'msg-15', 'msg-16', 'msg-17']) {
        if (harness.hasMountedItem(id)) {
          harness.layoutItem(id, 60);
        }
      }
      harness.scroll(harness.listRef.current!.getState().contentLength - VIEWPORT_HEIGHT, 50);
      for (const id of ['msg-12', 'msg-13', 'msg-14', 'msg-15', 'msg-16', 'msg-17']) {
        if (harness.hasMountedItem(id)) {
          harness.layoutItem(id, 60);
        }
      }
    } else {
      harness.layoutItem('msg-17', 120);
    }

    // Move upward with non-zero velocity so updateItemPositions enables shouldOptimize
    // and breaks early once currentRowTop > scrollBottomBuffered + 1000.
    harness.scroll(900, 50);
    harness.scroll(600, 50);
    expect(harness.hasMountedItem('msg-2')).toBe(true);

    // Grow msg-2 drastically while velocity is non-zero.
    // On unpatched LegendList, updateItemPositions breaks early around i=14 and skips
    // updating positions[15..17] and totalSize, while calculateItemsInView clears minIndexSizeChanged.
    harness.layoutItem('msg-2', 4000);
  }

  function assertExactPrefixSums(
    state: ReturnType<LegendListRef['getState']>,
    count = ITEM_COUNT,
    knownByIndex?: Record<number, number>,
  ) {
    expect(state.positionAtIndex(0)).toBe(0);
    for (let i = 0; i < count; i += 1) {
      const pos = state.positionAtIndex(i);
      const nextPos = i + 1 < count ? state.positionAtIndex(i + 1) : state.contentLength;
      const span = nextPos - pos;
      const known = knownByIndex?.[i] ?? state.sizeAtIndex(i);
      if (known !== undefined) {
        expect(span).toBe(known);
      } else {
        // LegendList 3.10 may cache per-type average estimates for unmeasured rows
        // instead of ESTIMATED_ITEM_SIZE; every span must remain positive and exact.
        expect(span).toBeGreaterThan(0);
      }
    }
  }

  test('growing a tall message during upward velocity keeps positions exact and tail non-overlapping', () => {
    const harness = mountList();
    triggerDidBreakEarlyGrowthOnMsg2(harness, { keepTailMounted: true });

    const stateBeforeTail = harness.listRef.current!.getState();
    const msg2Top = stateBeforeTail.positionAtIndex(2);
    expect(harness.hasMountedItem('msg-17')).toBe(true);

    // Even BEFORE msg-17 reports onLayout, positions[] must satisfy exact prefix sums
    // and keep msg-17 positioned below msg-2 (no stale overlap or broken binary search).
    assertExactPrefixSums(stateBeforeTail);
    expect(stateBeforeTail.positionAtIndex(17)).toBeGreaterThanOrEqual(msg2Top + 4000);
    expect(harness.getContainersLayerHeight()).toBeCloseTo(stateBeforeTail.contentLength, 0);
    expect(
      stateBeforeTail.positionAtIndex(17) +
        (stateBeforeTail.sizeAtIndex(17) ?? ESTIMATED_ITEM_SIZE),
    ).toBeCloseTo(stateBeforeTail.contentLength, 0);

    const expectedTotal =
      stateBeforeTail.contentLength +
      (140 - (stateBeforeTail.sizeAtIndex(17) ?? ESTIMATED_ITEM_SIZE));

    // Path B: trigger a live tail height update (simulating streaming desktop agent tool steps).
    harness.layoutItem('msg-17', 140);

    const stateAfterTail = harness.listRef.current!.getState();
    assertExactPrefixSums(stateAfterTail);
    expect(stateAfterTail.contentLength).toBeGreaterThanOrEqual(msg2Top + 4000);
    expect(stateAfterTail.contentLength).toBeCloseTo(expectedTotal, 0);
    expect(stateAfterTail.positionAtIndex(17) + 140).toBeCloseTo(expectedTotal, 0);
    expect(harness.getContainersLayerHeight()).toBeCloseTo(stateAfterTail.contentLength, 0);
  });

  test('scrollToEnd after upward-velocity growth targets the true bottom on the first dispatch', async () => {
    const harness = mountList();
    triggerDidBreakEarlyGrowthOnMsg2(harness);

    const stateBefore = harness.listRef.current!.getState();
    assertExactPrefixSums(stateBefore);
    const expectedTotal = Array.from({ length: ITEM_COUNT }, (_, i) => {
      if (i === 2) return 4000;
      return stateBefore.sizeAtIndex(i) ?? ESTIMATED_ITEM_SIZE;
    }).reduce((sum, size) => sum + size, 0);

    harness.scrollToSpy.mockClear();

    let scrollPromise!: Promise<void>;
    act(() => {
      scrollPromise = harness.listRef.current!.scrollToEnd({ animated: false });
    });
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    const firstScrollCall = harness.scrollToSpy.mock.calls[0]?.[0] as { y?: number } | undefined;
    const lastScrollCall = harness.scrollToSpy.mock.calls.at(-1)?.[0] as { y?: number } | undefined;
    // Complete the mocked scroll gesture so the imperative promise resolves cleanly.
    if (typeof lastScrollCall?.y === 'number') {
      harness.scroll(lastScrollCall.y, 16);
    }
    await act(async () => {
      jest.advanceTimersByTime(500);
      await scrollPromise;
    });

    const stateAfter = harness.listRef.current!.getState();

    assertExactPrefixSums(stateAfter);
    expect(stateAfter.positionAtIndex(17) + 120).toBeCloseTo(expectedTotal, 0);
    expect(stateAfter.contentLength).toBeCloseTo(expectedTotal, 0);
    expect(firstScrollCall?.y).toBeGreaterThanOrEqual(expectedTotal - VIEWPORT_HEIGHT - 1);
    expect(lastScrollCall?.y).toBeGreaterThanOrEqual(expectedTotal - VIEWPORT_HEIGHT - 1);
  });

  test('ContainersLayer animated height and positions stay synced when averageSize grows during upward scroll', () => {
    const harness = mountList();

    // Path A: measure one tall item first so averageSize diverges from estimatedItemSize (300),
    // ensuring unmeasured items touched during updateItemPositions stay synced with both
    // positions[] and ContainersLayer's animated height even without a mounted tail row.
    harness.layoutItem('msg-0', 900);
    const maxBottom = harness.listRef.current!.getState().contentLength - VIEWPORT_HEIGHT;
    harness.scroll(maxBottom, 50);
    harness.scroll(500, 50);
    harness.scroll(300, 50);
    harness.layoutItem('msg-1', 1800);

    const state = harness.listRef.current!.getState();
    assertExactPrefixSums(state);
    expect(harness.getContainersLayerHeight()).toBeCloseTo(state.contentLength, 0);
    expect(
      state.positionAtIndex(ITEM_COUNT - 1) +
        (state.sizeAtIndex(ITEM_COUNT - 1) ?? ESTIMATED_ITEM_SIZE),
    ).toBeCloseTo(state.contentLength, 0);
  });

  test('changing itemType between assistant-empty and assistant never poisons averageSizes negative', () => {
    const listRef = createRef<LegendListRef>();
    const scrollToSpy = jest.fn();
    let latestScrollProps: CapturedScrollProps = {};

    const MockScrollView = forwardRef<ScrollView, ScrollViewProps>(
      function MockScrollView(scrollProps, forwardedRef) {
        useLayoutEffect(() => {
          latestScrollProps = {
            onLayout: scrollProps.onLayout,
            onScroll: scrollProps.onScroll,
            onScrollBeginDrag: scrollProps.onScrollBeginDrag,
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
                cb(0, 0, 400, VIEWPORT_HEIGHT);
              },
              scrollTo: scrollToSpy,
              scrollToEnd: jest.fn(),
            }) as unknown as ScrollView,
          [],
        );
        return <View testID="mock-scroll-view">{scrollProps.children}</View>;
      },
    );

    const renderList = (data: MockItem[]) => (
      <LegendList<MockItem>
        ref={listRef}
        data={data}
        drawDistance={80}
        estimatedItemSize={ESTIMATED_ITEM_SIZE}
        getItemType={(item) => item.type}
        keyExtractor={(item) => item.id}
        maintainVisibleContentPosition={{ data: true }}
        recycleItems={false}
        renderItem={({ item }) => <Text testID={`item-${item.id}`}>{item.label}</Text>}
        renderScrollComponent={(scrollProps) => <MockScrollView {...scrollProps} />}
      />
    );

    const baseItems: MockItem[] = [
      { id: 'pending-empty', label: 'Empty', type: 'assistant-empty' },
      { id: 'u-4', label: 'User 4', type: 'user' },
      { id: 'turn-4', label: 'Turn 4', type: 'assistant-empty' },
    ];

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(renderList(baseItems));
    });
    cleanups.push(() => {
      act(() => {
        renderer.unmount();
      });
    });

    act(() => {
      latestScrollProps.onLayout?.(createLayoutEvent(VIEWPORT_HEIGHT));
      jest.runOnlyPendingTimers();
    });

    const layoutItem = (id: string, height: number) => {
      act(() => {
        findContainerOnLayout(renderer, id)(createLayoutEvent(height));
      });
    };

    // 1. Both pending-empty and turn-4 start as assistant-empty (98px).
    layoutItem('pending-empty', 98);
    layoutItem('u-4', 284);
    layoutItem('turn-4', 98);

    // 2. turn-4 switches to assistant and streams to 16359px.
    act(() => {
      renderer.update(
        renderList([
          baseItems[0]!,
          baseItems[1]!,
          { id: 'turn-4', label: 'Turn 4 streaming', type: 'assistant' },
        ]),
      );
    });
    layoutItem('turn-4', 16359);

    // 3. turn-4 briefly reverts to assistant-empty (98px) during completion transition.
    act(() => {
      renderer.update(
        renderList([
          baseItems[0]!,
          baseItems[1]!,
          { id: 'turn-4', label: 'Turn 4 collapsed', type: 'assistant-empty' },
        ]),
      );
    });
    layoutItem('turn-4', 98);

    // 4. turn-4 returns to assistant and settles at 16473px.
    act(() => {
      renderer.update(
        renderList([
          baseItems[0]!,
          baseItems[1]!,
          { id: 'turn-4', label: 'Turn 4 settled', type: 'assistant' },
        ]),
      );
    });
    layoutItem('turn-4', 16473);

    const averagesAfterTransition = listRef.current!.getState().getAverageItemSizes();
    expect(averagesAfterTransition['assistant-empty']).toEqual({ average: 98, count: 1 });
    expect(averagesAfterTransition['assistant']).toEqual({ average: 16473, count: 1 });

    // 5. Append unmeasured Turn 5 (user + assistant-empty).
    act(() => {
      renderer.update(
        renderList([
          baseItems[0]!,
          baseItems[1]!,
          { id: 'turn-4', label: 'Turn 4 settled', type: 'assistant' },
          { id: 'u-5', label: 'User 5', type: 'user' },
          { id: 'turn-5', label: 'Turn 5', type: 'assistant-empty' },
        ]),
      );
    });

    const stateAfterAppend = listRef.current!.getState();
    const expectedTotal = 98 + 284 + 16473 + 284 + 98;
    // Exact check ensures turn-5 uses the migrated 98px average rather than negative or 300px fallback.
    expect(stateAfterAppend.positionAtIndex(4)).toBe(expectedTotal - 98);
    expect(stateAfterAppend.contentLength).toBe(expectedTotal);
    expect(findContainersLayerHeight(renderer)).toBe(expectedTotal);

    scrollToSpy.mockClear();
    act(() => {
      void listRef.current!.scrollToEnd({ animated: false });
    });
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    const scrollTarget = (scrollToSpy.mock.calls.at(-1)?.[0] as { y?: number } | undefined)?.y;
    expect(scrollTarget).toBe(expectedTotal - VIEWPORT_HEIGHT);
  });

  test('viewport resize with changed type averages during upward scroll keeps tail prefix sums exact', () => {
    const listRef = createRef<LegendListRef>();
    let latestScrollProps: CapturedScrollProps = {};

    const MockScrollView = forwardRef<ScrollView, ScrollViewProps>(
      function MockScrollView(scrollProps, forwardedRef) {
        useLayoutEffect(() => {
          latestScrollProps = {
            onLayout: scrollProps.onLayout,
            onScroll: scrollProps.onScroll,
            onScrollBeginDrag: scrollProps.onScrollBeginDrag,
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
                cb(0, 0, 400, VIEWPORT_HEIGHT);
              },
              scrollTo: jest.fn(),
              scrollToEnd: jest.fn(),
            }) as unknown as ScrollView,
          [],
        );
        return <View testID="mock-scroll-view">{scrollProps.children}</View>;
      },
    );

    const makeData = (row2Type: MockItem['type']): MockItem[] =>
      Array.from({ length: ITEM_COUNT }, (_, i) => ({
        id: `msg-${i}`,
        label: `Message ${i}`,
        type: i === 2 ? row2Type : i % 2 === 0 ? 'assistant' : 'user',
      }));

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <LegendList<MockItem>
          ref={listRef}
          data={makeData('assistant-empty')}
          drawDistance={80}
          estimatedItemSize={ESTIMATED_ITEM_SIZE}
          getItemType={(item) => item.type}
          keyExtractor={(item) => item.id}
          maintainVisibleContentPosition={{ data: true }}
          recycleItems={false}
          renderItem={({ item }) => <Text testID={`item-${item.id}`}>{item.label}</Text>}
          renderScrollComponent={(scrollProps) => <MockScrollView {...scrollProps} />}
        />,
      );
    });
    cleanups.push(() => {
      act(() => {
        renderer.unmount();
      });
    });

    act(() => {
      latestScrollProps.onLayout?.(createLayoutEvent(VIEWPORT_HEIGHT));
      jest.runOnlyPendingTimers();
    });

    const layoutItem = (id: string, height: number) => {
      act(() => {
        findContainerOnLayout(renderer, id)(createLayoutEvent(height));
      });
    };

    layoutItem('msg-0', 300);
    layoutItem('msg-1', 300);
    layoutItem('msg-2', 900);

    // Switch msg-2 to assistant at the same height (900), pushing assistant average to 600.
    act(() => {
      renderer.update(
        <LegendList<MockItem>
          ref={listRef}
          data={makeData('assistant')}
          drawDistance={80}
          estimatedItemSize={ESTIMATED_ITEM_SIZE}
          getItemType={(item) => item.type}
          keyExtractor={(item) => item.id}
          maintainVisibleContentPosition={{ data: true }}
          recycleItems={false}
          renderItem={({ item }) => <Text testID={`item-${item.id}`}>{item.label}</Text>}
          renderScrollComponent={(scrollProps) => <MockScrollView {...scrollProps} />}
        />,
      );
    });
    layoutItem('msg-2', 900);
    expect(listRef.current!.getState().getAverageItemSizes()['assistant']).toEqual({
      average: 600,
      count: 2,
    });

    // Scroll with upward velocity and grow the viewport; preferCachedSize is false under MVCP.
    act(() => {
      jest.advanceTimersByTime(50);
      latestScrollProps.onScroll?.(
        createScrollEvent(200, listRef.current!.getState().contentLength),
      );
    });
    act(() => {
      jest.advanceTimersByTime(50);
      latestScrollProps.onScroll?.(
        createScrollEvent(20, listRef.current!.getState().contentLength),
      );
    });
    act(() => {
      latestScrollProps.onLayout?.(createLayoutEvent(620));
    });

    const stateAfterResize = listRef.current!.getState();
    for (let i = 0; i < ITEM_COUNT - 1; i += 1) {
      expect(stateAfterResize.positionAtIndex(i + 1)).toBeGreaterThan(
        stateAfterResize.positionAtIndex(i),
      );
    }
    const lastPos = stateAfterResize.positionAtIndex(ITEM_COUNT - 1);
    const lastExpectedSize = stateAfterResize.sizeAtIndex(ITEM_COUNT - 1) ?? 300;
    expect(stateAfterResize.contentLength).toBe(lastPos + lastExpectedSize);
    expect(findContainersLayerHeight(renderer)).toBe(stateAfterResize.contentLength);
  });

  test('migrates averageSizes on equal-height switches and removes entries on zero, fixed, and clearCaches', () => {
    const listRef = createRef<LegendListRef>();
    let latestScrollProps: CapturedScrollProps = {};
    let fixedSizes: Record<string, number> = {};

    const MockScrollView = forwardRef<ScrollView, ScrollViewProps>(
      function MockScrollView(scrollProps, forwardedRef) {
        useLayoutEffect(() => {
          latestScrollProps = {
            onLayout: scrollProps.onLayout,
            onScroll: scrollProps.onScroll,
            onScrollBeginDrag: scrollProps.onScrollBeginDrag,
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
                cb(0, 0, 400, VIEWPORT_HEIGHT);
              },
              scrollTo: jest.fn(),
              scrollToEnd: jest.fn(),
            }) as unknown as ScrollView,
          [],
        );
        return <View testID="mock-scroll-view">{scrollProps.children}</View>;
      },
    );

    const renderList = (data: MockItem[]) => (
      <LegendList<MockItem>
        ref={listRef}
        data={data}
        drawDistance={80}
        estimatedItemSize={ESTIMATED_ITEM_SIZE}
        getFixedItemSize={(item) => fixedSizes[item.id]}
        getItemType={(item) => item.type}
        keyExtractor={(item) => item.id}
        maintainVisibleContentPosition={{ data: true }}
        recycleItems={false}
        renderItem={({ item }) => <Text testID={`item-${item.id}`}>{item.label}</Text>}
        renderScrollComponent={(scrollProps) => <MockScrollView {...scrollProps} />}
      />
    );

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        renderList([
          { id: 'a-1', label: 'Assistant 1', type: 'assistant' },
          { id: 'a-2', label: 'Empty 2', type: 'assistant-empty' },
        ]),
      );
    });
    cleanups.push(() => {
      act(() => {
        renderer.unmount();
      });
    });

    act(() => {
      latestScrollProps.onLayout?.(createLayoutEvent(VIEWPORT_HEIGHT));
      jest.runOnlyPendingTimers();
    });

    const layoutItem = (id: string, height: number) => {
      act(() => {
        findContainerOnLayout(renderer, id)(createLayoutEvent(height));
      });
    };

    layoutItem('a-1', 400);
    layoutItem('a-2', 98);
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({
      assistant: { average: 400, count: 1 },
      'assistant-empty': { average: 98, count: 1 },
    });

    // Equal-height switch (filtered by isNativeLayoutNoise on native): 98px migrates cleanly.
    act(() => {
      renderer.update(
        renderList([
          { id: 'a-1', label: 'Assistant 1', type: 'assistant' },
          { id: 'a-2', label: 'Assistant 2', type: 'assistant' },
        ]),
      );
    });
    layoutItem('a-2', 98);
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({
      assistant: { average: 249, count: 2 },
    });

    // Zero-height measurement removes a-2's variable average contribution.
    layoutItem('a-2', 0);
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({
      assistant: { average: 400, count: 1 },
    });

    // Switching a-1 to a fixed size matching its known height removes its contribution on early return.
    fixedSizes = { 'a-1': 400 };
    act(() => {
      renderer.update(
        renderList([
          { id: 'a-1', label: 'Assistant 1', type: 'assistant' },
          { id: 'a-2', label: 'Assistant 2', type: 'assistant' },
        ]),
      );
    });
    layoutItem('a-1', 400);
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({});

    // Switching a-1 back from fixed to dynamic at the SAME height (400) restores its contribution.
    fixedSizes = {};
    act(() => {
      renderer.update(
        renderList([
          { id: 'a-1', label: 'Assistant 1', type: 'assistant' },
          { id: 'a-2', label: 'Assistant 2', type: 'assistant' },
        ]),
      );
    });
    layoutItem('a-1', 400);
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({
      assistant: { average: 400, count: 1 },
    });

    // Populate TWO distinct keys, clearCaches, then re-measure BOTH with new heights:
    // if averageSizeEntries wasn't cleared, a-2's stale { size: 300, type: 'assistant' } entry
    // would leave the bucket at { average: 120, count: 1 } instead of { average: 210, count: 2 }.
    layoutItem('a-2', 300);
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({
      assistant: { average: 350, count: 2 },
    });
    act(() => {
      listRef.current!.clearCaches();
    });
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({});
    layoutItem('a-1', 120);
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({
      assistant: { average: 120, count: 1 },
    });
    layoutItem('a-2', 300);
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({
      assistant: { average: 210, count: 2 },
    });
  });

  test('removes averageSizes entry via Fabric canSkipMeasurement without manual onLayout', () => {
    const globalWithFabric = globalThis as { nativeFabricUIManager?: unknown };
    const hadFabricGlobal = Object.prototype.hasOwnProperty.call(
      globalWithFabric,
      'nativeFabricUIManager',
    );
    const prevFabricGlobal = globalWithFabric.nativeFabricUIManager;
    let FabricLegendList!: typeof LegendList;

    try {
      globalWithFabric.nativeFabricUIManager = {};
      jest.isolateModules(() => {
        // Reuse the outer React and react-native modules so hooks and Animated share one dispatcher.
        jest.doMock('react', () => ReactModule);
        jest.doMock('react-native', () => ReactNativeModule);
        FabricLegendList = (
          jest.requireActual('../../../../../../node_modules/@legendapp/list/react-native.js') as {
            LegendList: typeof LegendList;
          }
        ).LegendList;
      });
    } finally {
      jest.dontMock('react');
      jest.dontMock('react-native');
      if (hadFabricGlobal) {
        globalWithFabric.nativeFabricUIManager = prevFabricGlobal;
      } else {
        delete globalWithFabric.nativeFabricUIManager;
      }
    }

    const listRef = createRef<LegendListRef>();
    let latestScrollProps: CapturedScrollProps = {};
    let fixedSizes: Record<string, number> = {};

    const MockScrollView = forwardRef<ScrollView, ScrollViewProps>(
      function MockScrollView(scrollProps, forwardedRef) {
        useLayoutEffect(() => {
          latestScrollProps = {
            onLayout: scrollProps.onLayout,
            onScroll: scrollProps.onScroll,
            onScrollBeginDrag: scrollProps.onScrollBeginDrag,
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
                cb(0, 0, 400, VIEWPORT_HEIGHT);
              },
              scrollTo: jest.fn(),
              scrollToEnd: jest.fn(),
            }) as unknown as ScrollView,
          [],
        );
        return <View testID="mock-scroll-view">{scrollProps.children}</View>;
      },
    );

    const renderList = (data: MockItem[]) => (
      <FabricLegendList<MockItem>
        ref={listRef}
        data={data}
        drawDistance={80}
        estimatedItemSize={ESTIMATED_ITEM_SIZE}
        getFixedItemSize={(item) => fixedSizes[item.id]}
        getItemType={(item) => item.type}
        keyExtractor={(item) => item.id}
        maintainVisibleContentPosition={{ data: true }}
        recycleItems={false}
        renderItem={({ item }) => <Text testID={`item-${item.id}`}>{item.label}</Text>}
        renderScrollComponent={(scrollProps) => <MockScrollView {...scrollProps} />}
      />
    );

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(renderList([{ id: 'a-1', label: 'Assistant 1', type: 'assistant' }]));
    });
    cleanups.push(() => {
      act(() => {
        renderer.unmount();
      });
    });

    act(() => {
      latestScrollProps.onLayout?.(createLayoutEvent(VIEWPORT_HEIGHT));
      jest.runOnlyPendingTimers();
    });

    act(() => {
      findContainerOnLayout(renderer, 'a-1')(createLayoutEvent(400));
    });
    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({
      assistant: { average: 400, count: 1 },
    });

    // Switch a-1 to fixed size matching its known height (400) and trigger a data update
    // WITHOUT manually invoking onLayout so ContainerLayoutCoordinator hits canSkipMeasurement.
    fixedSizes = { 'a-1': 400 };
    act(() => {
      renderer.update(renderList([{ id: 'a-1', label: 'Assistant 1', type: 'assistant' }]));
      jest.runOnlyPendingTimers();
    });

    expect(listRef.current!.getState().getAverageItemSizes()).toEqual({});
  });

  test('multi-column prepareColumnStartState respects preferCachedSize during upward scroll', () => {
    const listRef = createRef<LegendListRef>();
    let latestScrollProps: CapturedScrollProps = {};

    const MockScrollView = forwardRef<ScrollView, ScrollViewProps>(
      function MockScrollView(scrollProps, forwardedRef) {
        useLayoutEffect(() => {
          latestScrollProps = {
            onLayout: scrollProps.onLayout,
            onScroll: scrollProps.onScroll,
            onScrollBeginDrag: scrollProps.onScrollBeginDrag,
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
                cb(0, 0, 400, VIEWPORT_HEIGHT);
              },
              scrollTo: jest.fn(),
              scrollToEnd: jest.fn(),
            }) as unknown as ScrollView,
          [],
        );
        return <View testID="mock-scroll-view">{scrollProps.children}</View>;
      },
    );

    const MULTI_COUNT = 30;
    const data: MockItem[] = Array.from({ length: MULTI_COUNT }, (_, i) => ({
      id: `mc-${i}`,
      label: `Item ${i}`,
      // mc-2 (row 1, col 0) stays unmeasured while mc-16 (row 8, col 0) raises assistant-empty avg to 900.
      type: i === 2 || i === 16 ? 'assistant-empty' : i % 2 === 0 ? 'assistant' : 'user',
    }));

    const renderList = () => (
      <LegendList<MockItem>
        ref={listRef}
        data={data}
        drawDistance={80}
        estimatedItemSize={ESTIMATED_ITEM_SIZE}
        getItemType={(item) => item.type}
        keyExtractor={(item) => item.id}
        maintainVisibleContentPosition={{ data: true }}
        numColumns={2}
        recycleItems={false}
        renderItem={({ item }) => <Text testID={`item-${item.id}`}>{item.label}</Text>}
        renderScrollComponent={(scrollProps) => <MockScrollView {...scrollProps} />}
      />
    );

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(renderList());
    });
    cleanups.push(() => {
      act(() => {
        renderer.unmount();
      });
    });

    act(() => {
      latestScrollProps.onLayout?.(createLayoutEvent(VIEWPORT_HEIGHT));
      jest.runOnlyPendingTimers();
    });

    const hasMountedItem = (id: string) =>
      renderer.root.findAllByProps({ testID: `item-${id}` }).length > 0;

    const layoutItem = (id: string, height: number) => {
      act(() => {
        findContainerOnLayout(renderer, id)(createLayoutEvent(height));
      });
    };

    // Scroll to y = 2400 (row 8, mc-16) while leaving mc-2 offscreen and unmeasured (cached at 300).
    act(() => {
      jest.advanceTimersByTime(50);
      latestScrollProps.onScroll?.(
        createScrollEvent(2400, listRef.current!.getState().contentLength),
      );
    });
    for (let i = 0; i < MULTI_COUNT; i += 1) {
      if (i !== 2 && hasMountedItem(`mc-${i}`)) {
        layoutItem(`mc-${i}`, i === 16 ? 900 : 300);
      }
    }
    expect(listRef.current!.getState().getAverageItemSizes()['assistant-empty']).toEqual({
      average: 900,
      count: 1,
    });

    const row2PosBefore = listRef.current!.getState().positionAtIndex(4);
    expect(row2PosBefore).toBe(600);

    // Scroll upward with non-zero velocity to y = 700 so startBuffered lands on row 2 (index 4..5).
    act(() => {
      jest.advanceTimersByTime(50);
      latestScrollProps.onScroll?.(
        createScrollEvent(700, listRef.current!.getState().contentLength),
      );
    });

    const stateAtRow2 = listRef.current!.getState();
    expect(stateAtRow2.startBuffered).toBeGreaterThanOrEqual(4);
    expect(stateAtRow2.startBuffered).toBeLessThanOrEqual(5);

    // calculateItemsInView reads the PREVIOUS startBuffered (14 during the jump from 2400 -> 700),
    // so trigger a second upward scroll now that startBuffered is 4..5 to enter
    // prepareColumnStartState -> calculateRowMaxSize on row 1 (containing unmeasured mc-2)
    // with preferCachedSize = true and shouldOptimize = true.
    act(() => {
      jest.advanceTimersByTime(50);
      latestScrollProps.onScroll?.(createScrollEvent(680, stateAtRow2.contentLength));
    });

    const stateAfter = listRef.current!.getState();
    // With preferCachedSize forwarded, mc-2 keeps its cached 300px height (600, not 1200).
    expect(stateAfter.positionAtIndex(4)).toBe(row2PosBefore);
    for (let row = 0; row < MULTI_COUNT / 2 - 1; row += 1) {
      expect(stateAfter.positionAtIndex((row + 1) * 2)).toBeGreaterThan(
        stateAfter.positionAtIndex(row * 2),
      );
    }
    const lastRowStart = MULTI_COUNT - 2;
    const lastRowPos = stateAfter.positionAtIndex(lastRowStart);
    const lastRowMaxSize = Math.max(
      stateAfter.sizeAtIndex(lastRowStart) ?? ESTIMATED_ITEM_SIZE,
      stateAfter.sizeAtIndex(lastRowStart + 1) ?? ESTIMATED_ITEM_SIZE,
    );
    expect(stateAfter.contentLength).toBe(lastRowPos + lastRowMaxSize);
    expect(findContainersLayerHeight(renderer)).toBe(stateAfter.contentLength);
  });
});
