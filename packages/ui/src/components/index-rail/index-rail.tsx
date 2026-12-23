import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
  Platform,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptics } from '../../haptics';
import { useGlassCapabilities } from '../../materials/use-glass-capabilities';
import { duration } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils/cn';
import { useLiquidBackdropId } from '../../utils/liquid-backdrop-context';
import { IndexBackdrop } from './index-backdrop';
import { indexAtPosition } from './index-geometry';

const RAIL_INSET = 8;
const NAVIGATION_ITEM_HEIGHT = 48;
const ICON_SIZE = 20;
const LONG_PRESS_DURATION_MS = 500;
// The preview's 144-point minimum content height plus its border.
const ESTIMATED_PREVIEW_HEIGHT = 146;
const accessibilityActions = [{ name: 'increment' }, { name: 'decrement' }] as const;
// A single shared opacity reverses cleanly when a tap or drag interrupts fade-in.
const previewTiming = {
  duration: duration.instant,
  reduceMotion: ReduceMotion.Never,
} as const;

const RAIL_WIDTH = 48;

type RailAnchor = { key: string; label: string };

export type IndexRailProps<T extends RailAnchor> = {
  accessibilityLabel: string;
  accessibilityHint: string;
  accessibilityValueText: (anchor: T) => string;
  renderIcon: (anchor: T, size: number) => ReactNode;
  testID?: string;
  previewTestID?: string;
  scrollTestID?: string;
  activeIndex: number;
  anchors: readonly T[];
  bottomInset?: number;
  onNavigate: (index: number) => void;
};

/** Contacts-style rail with one direct target per group. */
function Rail<T extends RailAnchor>({
  accessibilityLabel,
  accessibilityHint,
  accessibilityValueText,
  renderIcon,
  testID,
  previewTestID,
  scrollTestID,
  activeIndex,
  anchors,
  bottomInset = 0,
  onNavigate,
}: IndexRailProps<T>) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffset = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const isMomentum = useSharedValue(false);
  const tapAnchorIndex = useSharedValue(-1);
  const previewAnchorIndex = useSharedValue(-1);
  const [measuredRailHeight, setMeasuredRailHeight] = useState(0);
  const [pressPreview, setPressPreview] = useState<{ index: number; centerY: number } | null>(null);
  const [retainedPreview, setRetainedPreview] = useState<{ index: number; centerY: number } | null>(
    null,
  );
  const [previewHeight, setPreviewHeight] = useState(ESTIMATED_PREVIEW_HEIGHT);
  const reducedMotion = useLiveReducedMotion();
  const {
    reducedTransparency,
    supportsAndroidGpuMaterial,
    supportsLiquidGlass: hasLiquidGlass,
  } = useGlassCapabilities();
  const backdropId = useLiquidBackdropId();
  const usesNativeLiquidGlass = Platform.OS === 'ios' && hasLiquidGlass && !reducedTransparency;
  const usesAndroidGpuSurface =
    Platform.OS === 'android' && backdropId !== undefined && supportsAndroidGpuMaterial;
  if (pressPreview && retainedPreview !== pressPreview) {
    setRetainedPreview(pressPreview);
  } else if (!pressPreview && retainedPreview && reducedMotion) {
    setRetainedPreview(null);
  }
  const previewOpacity = useSharedValue(0);
  const contentHeight = anchors.length * NAVIGATION_ITEM_HEIGHT + RAIL_INSET * 2;
  const highlightedIndex = pressPreview?.index ?? activeIndex;
  const activeAnchor = anchors[highlightedIndex] ?? anchors[0];
  const displayedPreview = pressPreview ?? retainedPreview;
  const displayedAnchor = displayedPreview === null ? undefined : anchors[displayedPreview.index];
  const hasVisiblePreview = Boolean(pressPreview && anchors[pressPreview.index]);
  const hasRetainedPreview = Boolean(retainedPreview);

  useLayoutEffect(() => {
    let current = true;
    const finishHide = () => {
      if (current) setRetainedPreview(null);
    };
    if (hasVisiblePreview) {
      previewOpacity.set(reducedMotion ? 1 : withTiming(1, previewTiming));
    } else if (hasRetainedPreview && !reducedMotion) {
      previewOpacity.set(
        withTiming(0, previewTiming, (finished) => {
          if (finished) scheduleOnRN(finishHide);
        }),
      );
    } else {
      previewOpacity.set(0);
    }
    return () => {
      current = false;
    };
  }, [hasRetainedPreview, hasVisiblePreview, previewOpacity, reducedMotion]);

  // UIKit drops UIGlassEffect when an ancestor mounts with low opacity; keep GlassView opaque while opening.
  const previewContainerStyle = useAnimatedStyle(() => ({
    opacity: usesNativeLiquidGlass && hasVisiblePreview ? 1 : previewOpacity.get(),
  }));
  const previewContentStyle = useAnimatedStyle(() => ({
    opacity: usesNativeLiquidGlass && hasVisiblePreview ? previewOpacity.get() : 1,
  }));

  const navigate = useCallback(
    (index: number) => {
      if (anchors[index]) {
        haptics.selection();
        onNavigate(index);
      }
    },
    [anchors, onNavigate],
  );
  const clearPreview = useCallback(() => {
    'worklet';
    if (previewAnchorIndex.get() >= 0) {
      previewAnchorIndex.set(-1);
      scheduleOnRN(setPressPreview, null);
    }
  }, [previewAnchorIndex]);
  const scrollGesture = useMemo(
    () =>
      Gesture.Native()
        .disallowInterruption(true)
        .onFinalize((_event, success) => {
          'worklet';
          // Android may cancel the gesture without emitting a scroll-end-drag event.
          if (!success) {
            isDragging.set(false);
          }
        }),
    [isDragging],
  );
  const gesture = useMemo(() => {
    const updatePreviewAt = (y: number) => {
      'worklet';
      const offset = scrollOffset.get();
      const index = indexAtPosition(y + offset, contentHeight, anchors.length, RAIL_INSET);
      if (index >= 0 && index !== previewAnchorIndex.get()) {
        previewAnchorIndex.set(index);
        scheduleOnRN(setPressPreview, {
          index,
          centerY: RAIL_INSET + (index + 0.5) * NAVIGATION_ITEM_HEIGHT - offset,
        });
      }
      return index;
    };

    // Keep the press scoped to the rail when the sheet can also be dragged.
    // Its lifetime also covers a held preview after the tap recognizer fails.
    const hold = Gesture.LongPress()
      .minDuration(0)
      .maxDistance(Number.MAX_SAFE_INTEGER)
      .shouldCancelWhenOutside(false)
      .cancelsTouchesInView(false)
      .simultaneousWithExternalGesture(scrollGesture)
      .onFinalize(() => {
        'worklet';
        clearPreview();
      });

    const tap = Gesture.Tap()
      .maxDuration(Number.MAX_SAFE_INTEGER)
      .simultaneousWithExternalGesture(scrollGesture)
      .onBegin((event) => {
        'worklet';
        tapAnchorIndex.set(isDragging.get() || isMomentum.get() ? -1 : updatePreviewAt(event.y));
      })
      .onEnd((_event, success) => {
        'worklet';
        const index = tapAnchorIndex.get();
        if (success && index >= 0) {
          scheduleOnRN(navigate, index);
        }
      });

    // Movement before the hold scrolls the rail. Once held, movement previews
    // the group under the finger while the rail stays still.
    const previewDrag = Gesture.Pan()
      .activateAfterLongPress(LONG_PRESS_DURATION_MS)
      .maxPointers(1)
      .blocksExternalGesture(scrollGesture)
      .onTouchesDown((_event, manager) => {
        'worklet';
        if (isDragging.get() || isMomentum.get()) {
          manager.fail();
        }
      })
      .onStart(() => {
        'worklet';
        tapAnchorIndex.set(-1);
      })
      .onUpdate(({ y }) => {
        'worklet';
        if (previewAnchorIndex.get() >= 0 && y >= 0 && y < measuredRailHeight) {
          updatePreviewAt(y);
        }
      });

    return Gesture.Simultaneous(hold, tap, previewDrag);
  }, [
    anchors.length,
    clearPreview,
    contentHeight,
    isDragging,
    isMomentum,
    measuredRailHeight,
    navigate,
    previewAnchorIndex,
    scrollGesture,
    scrollOffset,
    tapAnchorIndex,
  ]);
  const handleScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollOffset.set(event.contentOffset.y);
    },
    onBeginDrag: () => {
      isDragging.set(true);
      tapAnchorIndex.set(-1);
      clearPreview();
    },
    onEndDrag: () => {
      isDragging.set(false);
    },
    onMomentumBegin: () => {
      isMomentum.set(true);
    },
    onMomentumEnd: () => {
      isMomentum.set(false);
    },
  });
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    setMeasuredRailHeight(event.nativeEvent.layout.height);
  }, []);
  const handlePreviewLayout = useCallback((event: LayoutChangeEvent) => {
    setPreviewHeight(event.nativeEvent.layout.height);
  }, []);
  useEffect(() => {
    if (
      measuredRailHeight <= 0 ||
      previewAnchorIndex.get() >= 0 ||
      isDragging.get() ||
      isMomentum.get()
    ) {
      return;
    }

    const currentOffset = scrollOffset.get();
    const itemTop = RAIL_INSET + activeIndex * NAVIGATION_ITEM_HEIGHT;
    const itemBottom = itemTop + NAVIGATION_ITEM_HEIGHT;
    const targetOffset =
      itemTop < currentOffset
        ? itemTop - RAIL_INSET
        : itemBottom > currentOffset + measuredRailHeight
          ? itemBottom + RAIL_INSET - measuredRailHeight
          : currentOffset;
    const nextOffset = Math.max(0, Math.min(contentHeight - measuredRailHeight, targetOffset));
    if (nextOffset !== currentOffset) {
      scrollRef.current?.scrollTo({ animated: false, y: nextOffset });
    }
  }, [
    activeIndex,
    contentHeight,
    isDragging,
    isMomentum,
    measuredRailHeight,
    previewAnchorIndex,
    scrollOffset,
  ]);
  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const { actionName } = event.nativeEvent;
      if (actionName !== 'increment' && actionName !== 'decrement') {
        return;
      }

      const delta = actionName === 'increment' ? 1 : -1;
      const nextIndex = Math.min(anchors.length - 1, Math.max(0, activeIndex + delta));
      if (nextIndex !== activeIndex) {
        navigate(nextIndex);
      }
    },
    [activeIndex, anchors.length, navigate],
  );

  const previewTop = Math.max(
    0,
    Math.min(
      measuredRailHeight - previewHeight,
      (displayedPreview?.centerY ?? 0) - previewHeight / 2,
    ),
  );

  return (
    <View
      className="absolute bottom-0 right-0 top-0 justify-center"
      pointerEvents="box-none"
      style={{ paddingBottom: bottomInset, width: RAIL_WIDTH }}
    >
      <View
        accessibilityActions={accessibilityActions}
        accessibilityHint={accessibilityHint}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="adjustable"
        accessibilityValue={{
          max: anchors.length,
          min: 1,
          now: highlightedIndex + 1,
          text: activeAnchor ? accessibilityValueText(activeAnchor) : undefined,
        }}
        accessible
        className="w-full items-center"
        onAccessibilityAction={handleAccessibilityAction}
        onLayout={handleLayout}
        style={{ height: contentHeight, maxHeight: '80%' }}
        testID={testID}
      >
        <View
          className={cn(
            'absolute inset-y-0 w-9 rounded-full',
            !usesAndroidGpuSurface &&
              'shadow-sm shadow-constant-black/10 dark:shadow-constant-black/20',
          )}
          collapsable={false}
          pointerEvents="none"
        >
          <IndexBackdrop variant="rail" />
        </View>
        <GestureDetector gesture={gesture}>
          <View className="w-full flex-1 overflow-hidden rounded-full" collapsable={false}>
            <GestureDetector gesture={scrollGesture}>
              <Animated.ScrollView
                ref={scrollRef}
                bounces={false}
                contentContainerStyle={styles.scrollContent}
                nestedScrollEnabled
                onScroll={handleScroll}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                className="w-full flex-1"
                testID={scrollTestID}
              >
                {anchors.map((anchor, anchorIndex) => (
                  <View
                    className="items-center justify-center"
                    key={anchor.key}
                    pointerEvents="none"
                    style={styles.navigationItem}
                  >
                    <AnchorIcon isActive={anchorIndex === highlightedIndex}>
                      {renderIcon(anchor, ICON_SIZE)}
                    </AnchorIcon>
                  </View>
                ))}
              </Animated.ScrollView>
            </GestureDetector>
          </View>
        </GestureDetector>
        {displayedAnchor ? (
          <Animated.View
            accessibilityElementsHidden
            className="absolute right-16"
            importantForAccessibility="no-hide-descendants"
            onLayout={handlePreviewLayout}
            pointerEvents="none"
            style={[{ top: previewTop }, previewContainerStyle]}
            testID={previewTestID}
          >
            <View
              className={cn(
                'w-38 rounded-3xl border-continuous',
                !usesAndroidGpuSurface &&
                  'shadow-md shadow-constant-black/10 dark:shadow-constant-black/25',
              )}
              collapsable={false}
            >
              <IndexBackdrop variant="preview">
                <Animated.View
                  className="min-h-36 items-center justify-center gap-3 px-4 py-5"
                  style={previewContentStyle}
                >
                  <View className="size-12 overflow-hidden rounded-xl border-continuous">
                    {renderIcon(displayedAnchor, 48)}
                  </View>
                  <Text
                    className="w-full text-center font-semibold text-foreground text-lg"
                    ellipsizeMode="middle"
                    numberOfLines={2}
                  >
                    {displayedAnchor.label}
                  </Text>
                </Animated.View>
              </IndexBackdrop>
            </View>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

export const IndexRail = Object.assign(Rail, { width: RAIL_WIDTH });

function AnchorIcon({ children, isActive }: { children: ReactNode; isActive: boolean }) {
  return (
    <View
      className={
        isActive
          ? 'size-8 items-center justify-center rounded-full bg-secondary'
          : 'size-8 items-center justify-center opacity-80'
      }
    >
      <View className="size-5 overflow-hidden rounded-sm">{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingVertical: RAIL_INSET },
  navigationItem: { height: NAVIGATION_ITEM_HEIGHT },
});
