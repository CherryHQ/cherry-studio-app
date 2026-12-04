import { haptics } from '@cherrystudio/ui/haptics';
import { duration } from '@cherrystudio/ui/motion';
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
  type ScrollViewInstance,
  StyleSheet,
  View,
  type ViewInstance,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { ProviderAvatar } from '@/frontend/components/Avatar';

import {
  type ModelPickerFastScrollAnchor,
  modelPickerFastScrollIndexAtPosition,
} from '../utils/modelPickerFastScroll';
import { ModelPickerBackdrop } from './ModelPickerBackdrop';
import { ModelPickerProviderPreview } from './ModelPickerProviderPreview';

const RAIL_INSET = 8;
const NAVIGATION_ITEM_HEIGHT = 48;
const MAXIMUM_PROVIDER_ICON_SIZE = 20;
const LONG_PRESS_DURATION_MS = 500;
// The preview's 144-point minimum content height plus its border.
const ESTIMATED_PREVIEW_HEIGHT = 146;
const accessibilityActions = [{ name: 'increment' }, { name: 'decrement' }] as const;
// A single shared opacity reverses cleanly when a tap or drag interrupts fade-in.
const previewTiming = {
  duration: duration.instant,
  reduceMotion: ReduceMotion.System,
} as const;

export const MODEL_PICKER_FAST_SCROLLER_WIDTH = 48;

type ModelPickerFastScrollerProps = {
  activeIndex: number;
  anchors: readonly ModelPickerFastScrollAnchor[];
  blurTarget: RefObject<ViewInstance | null>;
  bottomInset?: number;
  onNavigate: (index: number) => void;
};

/** Contacts-style rail with one direct target per provider group. */
export function ModelPickerFastScroller({
  activeIndex,
  anchors,
  blurTarget,
  bottomInset = 0,
  onNavigate,
}: ModelPickerFastScrollerProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffset = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const isMomentum = useSharedValue(false);
  const tapAnchorIndex = useSharedValue(-1);
  const dragPreviewAnchorIndex = useSharedValue(-1);
  const didDragCrossAnchor = useSharedValue(false);
  const previewAnchorIndex = useSharedValue(-1);
  const [measuredRailHeight, setMeasuredRailHeight] = useState(0);
  const [pressPreview, setPressPreview] = useState<{ index: number; centerY: number } | null>(null);
  const [retainedPreview, setRetainedPreview] = useState<{ index: number; centerY: number } | null>(
    null,
  );
  const [previewHeight, setPreviewHeight] = useState(ESTIMATED_PREVIEW_HEIGHT);
  const reducedMotion = useReducedMotion();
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

  const previewStyle = useAnimatedStyle(() => ({ opacity: previewOpacity.get() }));

  const triggerSelectionHaptic = useCallback(() => {
    haptics.selection();
  }, []);
  const navigate = useCallback(
    (index: number) => {
      if (anchors[index]) {
        haptics.selection();
        onNavigate(index);
      }
    },
    [anchors, onNavigate],
  );
  const navigateWithoutHaptic = useCallback(
    (index: number) => {
      if (anchors[index]) {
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
    const updatePreviewAt = (y: number, emitHaptic = false) => {
      'worklet';
      const offset = scrollOffset.get();
      const index = modelPickerFastScrollIndexAtPosition(
        y + offset,
        contentHeight,
        anchors.length,
        RAIL_INSET,
      );
      if (index >= 0 && index !== previewAnchorIndex.get()) {
        previewAnchorIndex.set(index);
        if (emitHaptic) {
          didDragCrossAnchor.set(true);
          scheduleOnRN(triggerSelectionHaptic);
        }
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
    // the provider under the finger while the rail stays still, ticking haptics
    // across provider boundaries and jumping to the previewed provider on release.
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
        didDragCrossAnchor.set(false);
        dragPreviewAnchorIndex.set(previewAnchorIndex.get());
      })
      .onUpdate(({ y }) => {
        'worklet';
        if (previewAnchorIndex.get() >= 0 && y >= 0 && y < measuredRailHeight) {
          const index = updatePreviewAt(y, true);
          if (index >= 0) {
            dragPreviewAnchorIndex.set(index);
          }
        }
      })
      .onEnd((_event, success) => {
        'worklet';
        const index = dragPreviewAnchorIndex.get();
        const didCross = didDragCrossAnchor.get();
        dragPreviewAnchorIndex.set(-1);
        didDragCrossAnchor.set(false);
        if (success && index >= 0) {
          scheduleOnRN(didCross ? navigateWithoutHaptic : navigate, index);
        }
      })
      .onFinalize(() => {
        'worklet';
        dragPreviewAnchorIndex.set(-1);
        didDragCrossAnchor.set(false);
      });

    return Gesture.Simultaneous(hold, tap, previewDrag);
  }, [
    anchors.length,
    clearPreview,
    contentHeight,
    didDragCrossAnchor,
    dragPreviewAnchorIndex,
    isDragging,
    isMomentum,
    measuredRailHeight,
    navigate,
    navigateWithoutHaptic,
    previewAnchorIndex,
    scrollGesture,
    scrollOffset,
    tapAnchorIndex,
    triggerSelectionHaptic,
  ]);
  const handleScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollOffset.set(event.contentOffset.y);
    },
    onBeginDrag: () => {
      isDragging.set(true);
      tapAnchorIndex.set(-1);
      dragPreviewAnchorIndex.set(-1);
      didDragCrossAnchor.set(false);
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
  const accessibilityValueText = activeAnchor
    ? `${activeAnchor.label}, ${t('modelPicker.providerMarker')}`
    : undefined;

  return (
    <View
      className="absolute bottom-0 right-0 top-0 justify-center"
      pointerEvents="box-none"
      style={{ paddingBottom: bottomInset, width: MODEL_PICKER_FAST_SCROLLER_WIDTH }}
    >
      <View
        accessibilityActions={accessibilityActions}
        accessibilityHint={t('modelPicker.fastScrollHint')}
        accessibilityLabel={t('modelPicker.fastScroll')}
        accessibilityRole="adjustable"
        accessibilityValue={{
          max: anchors.length,
          min: 1,
          now: highlightedIndex + 1,
          text: accessibilityValueText,
        }}
        accessible
        className="w-full items-center"
        onAccessibilityAction={handleAccessibilityAction}
        onLayout={handleLayout}
        style={{ height: contentHeight, maxHeight: '80%' }}
        testID="model-picker-fast-scroller"
      >
        <View
          className="absolute inset-y-0 w-9 rounded-full border border-constant-white/65 shadow-sm shadow-constant-black/10 dark:border-border dark:shadow-constant-black/20"
          pointerEvents="none"
        >
          <View className="absolute inset-0 overflow-hidden rounded-full">
            <ModelPickerBackdrop blurTarget={blurTarget} variant="rail" />
          </View>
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
                style={styles.scrollView}
                testID="model-picker-provider-scroll"
              >
                {anchors.map((anchor, anchorIndex) => (
                  <View
                    className="items-center justify-center"
                    key={anchor.key}
                    pointerEvents="none"
                    style={styles.navigationItem}
                  >
                    <ModelPickerFastScrollAnchorIcon
                      anchor={anchor}
                      isActive={anchorIndex === highlightedIndex}
                    />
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
            style={[{ top: previewTop }, previewStyle]}
            testID="model-picker-provider-preview"
          >
            <ModelPickerProviderPreview anchor={displayedAnchor} blurTarget={blurTarget} />
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

function ModelPickerFastScrollAnchorIcon({
  anchor,
  isActive,
}: {
  anchor: ModelPickerFastScrollAnchor;
  isActive: boolean;
}) {
  return (
    <View
      className={
        isActive
          ? 'size-8 items-center justify-center rounded-full bg-secondary'
          : 'size-8 items-center justify-center opacity-80'
      }
    >
      <View className="size-5 overflow-hidden rounded-sm">
        <ProviderAvatar
          builtinOnly={anchor.provider.builtinOnly}
          presetProviderId={anchor.provider.presetProviderId}
          providerId={anchor.provider.id}
          providerName={anchor.provider.name}
          shape="rounded"
          size={MAXIMUM_PROVIDER_ICON_SIZE}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1, width: '100%' },
  scrollContent: { paddingVertical: RAIL_INSET },
  navigationItem: { height: NAVIGATION_ITEM_HEIGHT },
});
