import { AnimatedLegendList, type AnimatedLegendListProps } from '@legendapp/list/reanimated';
import { ScrollInteractionBoundary } from '@ui/components/scroll-interaction';
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import type {
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
  ScrollViewProps,
  ViewInstance,
} from 'react-native';
import Animated, {
  type SharedValue,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { getDrawerBranchOffset, type DrawerBranchRowLayout } from '../branch-layout';

type RowRegistration = {
  ref: RefObject<ViewInstance | null>;
  depth: number;
};
const BranchViewportContext = createContext<{
  offset: SharedValue<number>;
  register(id: string, ref: RefObject<ViewInstance | null>, depth: number): () => void;
  refresh(): void;
  setDisclosureAnimating(animating: boolean): void;
} | null>(null);

type DrawerBranchList<T> = Pick<
  AnimatedLegendListProps<T>,
  'data' | 'renderItem' | 'extraData' | 'keyExtractor' | 'ListFooterComponent' | 'alwaysRender'
>;

export type RenderDrawerViewport = <T>(header: ReactNode, list?: DrawerBranchList<T>) => ReactNode;

/** One vertical scroll owner; horizontal movement is a derived transform, never a pan gesture. */
export function DrawerBranchScrollView<T>({
  topInset,
  onEndReached,
  children,
  list,
  ...props
}: Pick<
  ScrollViewProps,
  | 'style'
  | 'contentContainerStyle'
  | 'contentInsetAdjustmentBehavior'
  | 'showsVerticalScrollIndicator'
> & {
  topInset: number;
  children: ReactNode;
  list?: DrawerBranchList<T>;
  onEndReached(): void;
}) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const registrations = useRef(new Map<string, RowRegistration>());
  const branchedRowCount = useRef(0);
  const generation = useRef(0);
  const active = useRef(true);
  const activeTransitions = useRef(0);
  const measureTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hasMeasurements = useRef(false);
  const rows = useSharedValue<DrawerBranchRowLayout[]>([]);
  const scrollY = useSharedValue(0);
  const nearEnd = useSharedValue(false);
  const offset = useDerivedValue(() => getDrawerBranchOffset(rows.get(), scrollY.get() + topInset));

  const refresh = useCallback(() => {
    if (!active.current) return;
    generation.current++;
    clearTimeout(measureTimer.current);
    if (!branchedRowCount.current) {
      if (hasMeasurements.current) {
        hasMeasurements.current = false;
        rows.set([]);
      }
      return;
    }
    if (activeTransitions.current > 0) return;
    // During a reveal, sibling positions change every frame. Measure once the layout settles.
    measureTimer.current = setTimeout(() => {
      measureTimer.current = undefined;
      const content = scrollRef.current?.getInnerViewRef();
      if (!content) return;
      const currentGeneration = generation.current;
      const entries = [...registrations.current.entries()];
      const measured: DrawerBranchRowLayout[] = [];
      let remaining = entries.length;
      const finish = () => {
        remaining--;
        if (!remaining && active.current && generation.current === currentGeneration) {
          hasMeasurements.current = measured.length > 0;
          rows.set(measured.sort((left, right) => left.top - right.top));
        }
      };
      for (const [id, entry] of entries) {
        const view = entry.ref.current;
        if (!view) {
          finish();
          continue;
        }
        // Measure in content coordinates; never combine an old window measurement with new scrollY.
        view.measureLayout(
          content,
          (_left, top, _width, height) => {
            if (registrations.current.get(id) === entry && height > 0)
              measured.push({ top, height, depth: entry.depth });
            finish();
          },
          finish,
        );
      }
    }, 32);
  }, [rows]);
  const setDisclosureAnimating = useCallback(
    (animating: boolean) => {
      if (animating) {
        activeTransitions.current++;
        generation.current++;
        clearTimeout(measureTimer.current);
        measureTimer.current = undefined;
        return;
      }
      if (!activeTransitions.current) return;
      activeTransitions.current--;
      if (activeTransitions.current === 0) refresh();
    },
    [refresh],
  );
  const register = useCallback(
    (id: string, ref: RefObject<ViewInstance | null>, depth: number) => {
      const entry = { ref, depth };
      registrations.current.set(id, entry);
      if (depth > 0) branchedRowCount.current++;
      refresh();
      return () => {
        if (registrations.current.get(id) !== entry) return;
        registrations.current.delete(id);
        if (depth > 0) branchedRowCount.current--;
        refresh();
      };
    },
    [refresh],
  );
  useLayoutEffect(() => {
    const registeredRows = registrations.current;
    active.current = true;
    refresh();
    return () => {
      active.current = false;
      activeTransitions.current = 0;
      clearTimeout(measureTimer.current);
      measureTimer.current = undefined;
      registeredRows.clear();
      branchedRowCount.current = 0;
    };
  }, [refresh]);
  const handleScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
    nearEnd.set(
      event.contentSize.height - event.layoutMeasurement.height - event.contentOffset.y <= 24,
    );
  });
  useAnimatedReaction(
    () => nearEnd.get(),
    (current, previous) => {
      if (current && !previous) scheduleOnRN(onEndReached);
    },
  );
  const listScrollValues = useMemo(() => ({ scrollOffset: scrollY }), [scrollY]);
  const listNearEnd = useRef(false);
  const handleListScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentSize, contentOffset, layoutMeasurement } = nativeEvent;
      const wasNearEnd = listNearEnd.current;
      listNearEnd.current = contentSize.height - layoutMeasurement.height - contentOffset.y <= 24;
      if (listNearEnd.current && !wasNearEnd) onEndReached();
    },
    [onEndReached],
  );
  const viewport = useMemo(
    () => ({ offset, register, refresh, setDisclosureAnimating }),
    [offset, register, refresh, setDisclosureAnimating],
  );

  const listHeaderComponent = useMemo(() => <>{children}</>, [children]);

  return (
    <BranchViewportContext value={viewport}>
      {/* Bind one interaction owner per concrete native scroll host so switching
          between list/scroll modes or drawer sources never inherits stale scroll state. */}
      <ScrollInteractionBoundary key={list ? 'list' : 'scroll'}>
        {(scrollHandlers) =>
          list ? (
            <AnimatedLegendList
              {...props}
              {...scrollHandlers}
              {...list}
              refScrollView={scrollRef}
              estimatedItemSize={44}
              ListHeaderComponent={listHeaderComponent}
              maintainVisibleContentPosition={false}
              onContentSizeChange={refresh}
              onScroll={handleListScroll}
              sharedValues={listScrollValues}
              recycleItems={false}
              scrollEventThrottle={16}
            />
          ) : (
            <Animated.ScrollView
              {...props}
              {...scrollHandlers}
              ref={scrollRef}
              onContentSizeChange={refresh}
              onScroll={handleScroll}
              scrollEventThrottle={16}
            >
              {children}
            </Animated.ScrollView>
          )
        }
      </ScrollInteractionBoundary>
    </BranchViewportContext>
  );
}

/** Parent groups can move a whole set of rows without changing each row's local layout. */
export function useDrawerBranchLayoutRefresh() {
  return use(BranchViewportContext)?.refresh;
}

/** Suppresses intermediate row measurement while a disclosure height transition is running. */
export function useDrawerBranchTransition() {
  return use(BranchViewportContext)?.setDisclosureAnimating;
}

export function useDrawerBranchRow(depth: number | undefined) {
  const viewport = use(BranchViewportContext);
  const ref = useRef<ViewInstance>(null);
  const id = useId();
  const register = viewport?.register;
  useLayoutEffect(
    () => (depth === undefined ? undefined : register?.(id, ref, depth)),
    [depth, id, register],
  );
  return { ref, viewport };
}
