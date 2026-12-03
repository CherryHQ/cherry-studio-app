import { Surface } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { duration, easing, pressMotion, spring } from '@cherrystudio/ui/motion';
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
  type LayoutChangeEvent,
  Platform,
  Pressable,
  type StyleProp,
  Text,
  View,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  ZoomIn,
} from 'react-native-reanimated';

import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

import {
  type DockDragPreviewState,
  getNavTitleKey,
  type NavDestinationId,
  type NavTabId,
} from './dockTabs';
import { NavIcon } from './NavIcon';
import type { DockRect, NavDragState } from './state';
import { usePinDragGesture } from './usePinDragGesture';

export const navChromeTimingConfig = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;

export const navTabLayout = LinearTransition.duration(duration.fast)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);
export const navPreviewEnter = ZoomIn.duration(duration.fast)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);
const navPillEnter = FadeIn.duration(duration.fast)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);
const navPillExit = FadeOut.duration(duration.fast)
  .easing(easing.settle)
  .reduceMotion(ReduceMotion.System);

const HORIZONTAL_PRESS_IN_TIMING = {
  duration: 100,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;
const HORIZONTAL_PRESS_OUT_TIMING = {
  duration: 180,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;
const ACTIVE_PILL_VISIBLE_STYLE: ViewStyle = { opacity: 1 };
const ACTIVE_PILL_HIDDEN_STYLE: ViewStyle = { opacity: 0 };
const SELECTION_TRACK_STYLE: ViewStyle = { direction: 'ltr' };
const GLASS_SELECTION_FILL = 'bg-foreground/10 dark:bg-foreground/15';
const FALLBACK_SELECTION_FILL = 'bg-secondary dark:bg-secondary-active';

const COLLAPSED_DETACHED_STYLE: ViewStyle = {
  height: 1,
  left: 0,
  opacity: 0,
  overflow: 'hidden',
  position: 'absolute',
  top: 0,
  width: 1,
};

const NOOP = () => undefined;

type DragStatusBanner = {
  boxClassName: string;
  label: string;
  textClassName: string;
};

function resolveDragStatusBanner(
  dragState: NavDragState | null,
  canDrop: boolean,
  isFull: boolean,
  t: (key: string) => string,
): DragStatusBanner | null {
  if (dragState?.source === 'more' && dragState.overDock && canDrop) {
    return {
      boxClassName: '',
      label: t('navigation.dropToPin'),
      textClassName: 'text-foreground text-xs font-medium',
    };
  }
  if (dragState?.source === 'more' && dragState.overDock && isFull) {
    return {
      boxClassName: 'bg-secondary/40',
      label: t('navigation.dockFullToast'),
      textClassName: 'text-muted-foreground text-xs font-medium',
    };
  }
  if (dragState?.source === 'dock' && dragState.draggingOut) {
    return {
      boxClassName: '',
      label: t('navigation.dropToUnpin'),
      textClassName: 'text-foreground text-xs font-medium',
    };
  }
  return null;
}

type NavDragStatusPillProps = {
  containerClassName?: string;
  dragState: NavDragState | null;
  pillTestID: string;
  preview: DockDragPreviewState;
  style: StyleProp<ViewStyle>;
};

/** Status pill anchored beside the floating dock or vertical rail while dragging. */
export function NavDragStatusPill({
  containerClassName,
  dragState,
  pillTestID,
  preview,
  style,
}: NavDragStatusPillProps) {
  const { t } = useTranslation();
  const statusBanner = resolveDragStatusBanner(dragState, preview.canDrop, preview.isFull, t);

  if (!statusBanner) {
    return null;
  }

  return (
    <Animated.View
      className={containerClassName}
      entering={navPillEnter}
      exiting={navPillExit}
      pointerEvents="none"
      style={style}
    >
      <Surface shape="pill">
        <View className={`px-3.5 py-1.5 ${statusBanner.boxClassName}`} testID={pillTestID}>
          <Text className={statusBanner.textClassName}>{statusBanner.label}</Text>
        </View>
      </Surface>
    </Animated.View>
  );
}

/** Measures the dock/rail capsule bounds in window coordinates whenever visibility or tab count updates. */
export function useMeasureNavBounds(
  containerRef: RefObject<ViewInstance | null>,
  enabled: boolean,
  tabCount: number,
  isDragging: boolean,
  registerDockRect: (rect: DockRect | null) => void,
) {
  const measureBounds = useCallback(() => {
    containerRef.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) {
        registerDockRect({ height, width, x, y });
      }
    });
  }, [containerRef, registerDockRect]);

  useEffect(() => {
    if (!enabled) return;
    measureBounds();
  }, [enabled, isDragging, measureBounds, tabCount]);

  return measureBounds;
}

type NavTabCapsuleProps = {
  color: string;
  filled: boolean;
  id: NavTabId;
  isActive: boolean;
  isDragPreview?: boolean;
};

function NavTabCapsule({ color, filled, id, isActive, isDragPreview = false }: NavTabCapsuleProps) {
  const capsuleClassName = 'h-11 w-11 items-center justify-center rounded-full';
  const stateClassName = isDragPreview
    ? 'bg-secondary-active border-border-selected border border-dashed'
    : isActive
      ? 'bg-secondary-active'
      : '';

  return (
    <View
      className={stateClassName ? `${capsuleClassName} ${stateClassName}` : capsuleClassName}
      collapsable={false}
    >
      <NavIcon color={color} filled={filled} id={id} size={22} />
    </View>
  );
}

type HorizontalTabLayout = { width: number; x: number };
type DockSelectionPillProps = {
  isGlassDock?: boolean;
  pillX: SharedValue<number>;
  width: number;
};

/** The dock keeps one selection pill and glides its translateX without layout-thrashing width. */
function DockSelectionPill({ isGlassDock = false, pillX, width }: DockSelectionPillProps) {
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pillX.get() }],
  }));

  // Slots and track share the row's physical left edge, even in RTL.
  // Measured slot x already includes the glass row's left padding.
  return (
    <View
      className={isGlassDock ? 'absolute inset-x-0 top-1 bottom-1' : 'absolute inset-0'}
      pointerEvents="none"
      style={SELECTION_TRACK_STYLE}
    >
      <Animated.View
        className={`${isGlassDock ? GLASS_SELECTION_FILL : FALLBACK_SELECTION_FILL} h-full rounded-full`}
        collapsable={false}
        style={[{ width }, animatedStyle]}
        testID="floating-nav-selection-pill"
      />
    </View>
  );
}

type NavHorizontalTabButtonProps = {
  accessibilityLabel: string;
  foregroundColor: string;
  gesture?: ReturnType<typeof usePinDragGesture>;
  hasSlidingPill: boolean;
  isActive: boolean;
  isDragPreview: boolean;
  isDraggingOut: boolean;
  isGlassDock?: boolean;
  mutedForegroundColor: string;
  onPress: () => void;
  rippleColor?: string;
  tabId: NavTabId;
  testIDPrefix: 'floating-nav' | 'vertical-rail';
};

function NavHorizontalTabButton({
  accessibilityLabel,
  foregroundColor,
  gesture,
  hasSlidingPill,
  isActive,
  isDragPreview,
  isDraggingOut,
  isGlassDock = false,
  mutedForegroundColor,
  onPress,
  rippleColor,
  tabId,
  testIDPrefix,
}: NavHorizontalTabButtonProps) {
  const isAndroid = Platform?.OS === 'android';
  const isVisualActive = isActive || isDragPreview;
  const isDragging = isDragPreview || isDraggingOut;
  const pressWashOpacity = useSharedValue(0);
  const pressScale = useSharedValue(1);
  const isPressScaledRef = useRef(false);

  const releasePressScale = useCallback(() => {
    if (isPressScaledRef.current) {
      isPressScaledRef.current = false;
      pressScale.set(withSpring(1, { ...pressMotion.pressOut, reduceMotion: ReduceMotion.System }));
    }
  }, [pressScale]);

  useEffect(() => {
    if (isGlassDock && isDragging) {
      pressWashOpacity.set(0);
      releasePressScale();
    }
  }, [isDragging, isGlassDock, pressWashOpacity, releasePressScale]);

  const handlePressIn = useCallback(() => {
    if (!isAndroid && !(isGlassDock && isDragging)) {
      pressWashOpacity.set(withTiming(1, HORIZONTAL_PRESS_IN_TIMING));
      if (isGlassDock) {
        isPressScaledRef.current = true;
        pressScale.set(
          withTiming(0.94, { ...pressMotion.pressIn, reduceMotion: ReduceMotion.System }),
        );
      }
    }
  }, [isAndroid, isDragging, isGlassDock, pressScale, pressWashOpacity]);

  const handlePressOut = useCallback(() => {
    if (!isAndroid) {
      pressWashOpacity.set(withTiming(0, HORIZONTAL_PRESS_OUT_TIMING));
      releasePressScale();
    }
  }, [isAndroid, pressWashOpacity, releasePressScale]);

  const handlePress = useCallback(() => {
    releasePressScale();
    if (!isActive && !isDraggingOut) {
      if (hasSlidingPill) {
        // Clear the pressed fill on commit so the target does not show a second selection pill.
        pressWashOpacity.set(0);
      }
      haptics.selection();
    }
    onPress();
  }, [hasSlidingPill, isActive, isDraggingOut, onPress, pressWashOpacity, releasePressScale]);

  const pressWashStyle = useAnimatedStyle(() => ({
    opacity: pressWashOpacity.get() * 0.75,
  }));
  const pressScaleStyle = useAnimatedStyle(() => ({ transform: [{ scale: pressScale.get() }] }));

  const content = (
    <>
      {/* Preserve the local layer's rounded clipping across Android state changes (#1899). */}
      <View
        className={`${isGlassDock ? GLASS_SELECTION_FILL : FALLBACK_SELECTION_FILL} absolute inset-0 rounded-full`}
        collapsable={false}
        pointerEvents="none"
        style={
          isDragPreview || (isActive && !hasSlidingPill)
            ? ACTIVE_PILL_VISIBLE_STYLE
            : ACTIVE_PILL_HIDDEN_STYLE
        }
        testID={`${testIDPrefix}-active-pill-${tabId}`}
      />
      {!isAndroid ? (
        <Animated.View
          className={`${isGlassDock ? 'bg-foreground/8 dark:bg-foreground/12' : FALLBACK_SELECTION_FILL} absolute inset-0 rounded-full`}
          pointerEvents="none"
          style={pressWashStyle}
          testID={`${testIDPrefix}-press-wash-${tabId}`}
        />
      ) : null}
      {isDragPreview ? (
        <View
          className="border-border-selected absolute inset-0 rounded-full border border-dashed"
          pointerEvents="none"
          testID={`${testIDPrefix}-dashed-border-${tabId}`}
        />
      ) : null}
      <NavIcon
        color={isVisualActive ? foregroundColor : mutedForegroundColor}
        filled={isVisualActive}
        id={tabId}
        size={24}
        strokeWidth={2}
      />
    </>
  );

  const pill = (
    <View className="h-[46px] w-full overflow-hidden rounded-full" collapsable={false}>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="tab"
        accessibilityState={{ selected: isActive }}
        android_ripple={
          isAndroid && rippleColor
            ? { borderless: false, color: rippleColor, foreground: true }
            : undefined
        }
        className={`h-full w-full items-center justify-center rounded-full ${
          isDraggingOut ? 'opacity-35' : ''
        }`}
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        testID={`${testIDPrefix}-tab-${tabId}`}
      >
        {isGlassDock ? (
          <Animated.View
            className="h-full w-full items-center justify-center"
            style={pressScaleStyle}
          >
            {content}
          </Animated.View>
        ) : (
          content
        )}
      </Pressable>
    </View>
  );

  return gesture ? <GestureDetector gesture={gesture}>{pill}</GestureDetector> : pill;
}

type NavMiddleTabButtonProps = {
  accessibilityLabel: string;
  buttonSizeClass: string;
  foregroundColor: string;
  hasSlidingPill: boolean;
  isActive: boolean;
  isDragPreview: boolean;
  isDraggingOut: boolean;
  isGlassDock?: boolean;
  mutedForegroundColor: string;
  onPress: () => void;
  orientation: 'horizontal' | 'vertical';
  rippleColor?: string;
  tabId: NavigationPinTabId;
  testIDPrefix: 'floating-nav' | 'vertical-rail';
};

function NavMiddleTabButton({
  accessibilityLabel,
  buttonSizeClass,
  foregroundColor,
  hasSlidingPill,
  isActive,
  isDragPreview,
  isDraggingOut,
  isGlassDock = false,
  mutedForegroundColor,
  onPress,
  orientation,
  rippleColor,
  tabId,
  testIDPrefix,
}: NavMiddleTabButtonProps) {
  const panGesture = usePinDragGesture(tabId, 'dock');

  if (orientation === 'horizontal') {
    return (
      <NavHorizontalTabButton
        accessibilityLabel={accessibilityLabel}
        foregroundColor={foregroundColor}
        gesture={panGesture}
        hasSlidingPill={hasSlidingPill}
        isActive={isActive}
        isDragPreview={isDragPreview}
        isDraggingOut={isDraggingOut}
        isGlassDock={isGlassDock}
        mutedForegroundColor={mutedForegroundColor}
        onPress={onPress}
        rippleColor={rippleColor}
        tabId={tabId}
        testIDPrefix={testIDPrefix}
      />
    );
  }

  return (
    <GestureDetector gesture={panGesture}>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="tab"
        accessibilityState={{ selected: isActive }}
        className={`${buttonSizeClass} items-center justify-center rounded-full ${
          isDraggingOut ? 'opacity-35' : ''
        }`}
        onPress={onPress}
        testID={`${testIDPrefix}-tab-${tabId}`}
      >
        <NavTabCapsule
          color={isActive || isDragPreview ? foregroundColor : mutedForegroundColor}
          filled={isActive || isDragPreview}
          id={tabId}
          isActive={isActive}
          isDragPreview={isDragPreview}
        />
      </Pressable>
    </GestureDetector>
  );
}

type NavTabStripProps = {
  activeDockTab: NavTabId | undefined;
  dragState: NavDragState | null;
  foregroundColor: string;
  isGlassDock?: boolean;
  maxItemWidth?: number;
  mutedForegroundColor: string;
  onSelectDestination: (id: NavDestinationId) => void;
  orientation: 'horizontal' | 'vertical';
  pinnedTabs: readonly NavigationPinTabId[];
  preview: DockDragPreviewState;
  rippleColor?: string;
  testIDPrefix: 'floating-nav' | 'vertical-rail';
};

/**
 * Shared dock/rail tab sequence: bookends (`chat`/`more`), draggable middle tabs, and
 * in-place drag-out concealment so active `GestureDetector` instances never unmount mid-gesture.
 */
export function NavTabStrip({
  activeDockTab,
  dragState,
  foregroundColor,
  isGlassDock = false,
  maxItemWidth,
  mutedForegroundColor,
  onSelectDestination,
  orientation,
  pinnedTabs,
  preview,
  rippleColor,
  testIDPrefix,
}: NavTabStripProps) {
  const { t } = useTranslation();
  const isHorizontal = orientation === 'horizontal';
  // Slide on iOS; keep instant selection and bounded native ripple on Android so tab switches never stutter mid-glide.
  const usesSlidingPill = isHorizontal && Platform?.OS === 'ios';
  const [tabLayouts, setTabLayouts] = useState<Partial<Record<NavTabId, HorizontalTabLayout>>>({});
  const pillX = useSharedValue(0);
  const pillInitializedRef = useRef(false);
  const pillTargetXRef = useRef<number | null>(null);
  const lastActiveDockTabRef = useRef<NavTabId | undefined>(undefined);
  // During drag previews the slot layout transitions independently. Let each slot own its fill.
  const activePillLayout =
    usesSlidingPill && !dragState && activeDockTab ? tabLayouts[activeDockTab] : undefined;
  const hasSlidingPill = activePillLayout !== undefined;

  const animatePillTo = useCallback(
    (targetX: number) => {
      pillTargetXRef.current = targetX;
      pillX.set(
        isGlassDock
          ? withSpring(targetX, { ...spring.tactile, reduceMotion: ReduceMotion.System })
          : withTiming(targetX, navChromeTimingConfig),
      );
    },
    [isGlassDock, pillX],
  );

  useLayoutEffect(() => {
    if (!activePillLayout) {
      pillInitializedRef.current = false;
      pillTargetXRef.current = null;
      lastActiveDockTabRef.current = undefined;
      return;
    }
    if (!pillInitializedRef.current) {
      pillX.set(activePillLayout.x);
      pillInitializedRef.current = true;
      pillTargetXRef.current = activePillLayout.x;
      lastActiveDockTabRef.current = activeDockTab;
      return;
    }
    if (pillTargetXRef.current === activePillLayout.x) {
      lastActiveDockTabRef.current = activeDockTab;
      return;
    }
    if (lastActiveDockTabRef.current !== activeDockTab) {
      animatePillTo(activePillLayout.x);
      lastActiveDockTabRef.current = activeDockTab;
      return;
    }
    pillX.set(activePillLayout.x);
    pillTargetXRef.current = activePillLayout.x;
  }, [activeDockTab, activePillLayout, animatePillTo, pillX]);
  const itemWrapperClassName = isHorizontal
    ? 'flex-1 max-w-[100px] items-center justify-center'
    : undefined;
  const itemWrapperStyle = maxItemWidth !== undefined ? { maxWidth: maxItemWidth } : undefined;
  const buttonSizeClass = 'h-11 w-11';
  const isDragOutUnpinning =
    dragState?.source === 'dock' && dragState.draggingOut && !preview.tabs.includes(dragState.id);

  const renderedTabs = useMemo(() => {
    const items = preview.tabs.map((id) => ({ detached: false, id }));
    if (isDragOutUnpinning && dragState) {
      const originalMiddleIndex = pinnedTabs.indexOf(dragState.id);
      const insertAt = Math.min(items.length, Math.max(1, originalMiddleIndex + 1));
      items.splice(insertAt, 0, { detached: true, id: dragState.id });
    }
    return items;
  }, [dragState, isDragOutUnpinning, pinnedTabs, preview.tabs]);

  function recordTabLayout(id: NavTabId, event: LayoutChangeEvent) {
    const { width, x } = event.nativeEvent.layout;
    if (width > 0) {
      if (usesSlidingPill && !dragState && !pillInitializedRef.current && id === activeDockTab) {
        pillX.set(x);
        pillInitializedRef.current = true;
        pillTargetXRef.current = x;
        lastActiveDockTabRef.current = id;
      }
      setTabLayouts((layouts) =>
        layouts[id]?.x === x && layouts[id]?.width === width
          ? layouts
          : { ...layouts, [id]: { width, x } },
      );
    }
  }

  return (
    <>
      {activePillLayout ? (
        <DockSelectionPill isGlassDock={isGlassDock} pillX={pillX} width={activePillLayout.width} />
      ) : null}
      {renderedTabs.map(({ detached, id: tabId }) => {
        const isActive = !detached && activeDockTab === tabId;
        const label = t(getNavTitleKey(tabId));
        const handlePress = () => {
          if (
            usesSlidingPill &&
            !dragState &&
            tabId !== activeDockTab &&
            pillInitializedRef.current
          ) {
            const nextLayout = tabLayouts[tabId];
            if (nextLayout) {
              animatePillTo(nextLayout.x);
            }
          }
          onSelectDestination(tabId);
        };
        const slotLayoutTransition = dragState && !detached ? navTabLayout : undefined;
        const onLayout =
          usesSlidingPill && !detached
            ? (event: LayoutChangeEvent) => recordTabLayout(tabId, event)
            : undefined;

        if (!detached && tabId === preview.previewTabId && dragState?.source === 'more') {
          return (
            <Animated.View
              key={tabId}
              className={itemWrapperClassName}
              entering={navPreviewEnter}
              layout={navTabLayout}
              onLayout={onLayout}
              style={itemWrapperStyle}
              testID={`${testIDPrefix}-preview-${tabId}`}
            >
              {isHorizontal ? (
                <View
                  className={`${isGlassDock ? GLASS_SELECTION_FILL : FALLBACK_SELECTION_FILL} h-[46px] w-full items-center justify-center overflow-hidden rounded-full`}
                  collapsable={false}
                >
                  <View
                    className="border-border-selected absolute inset-0 rounded-full border border-dashed"
                    pointerEvents="none"
                    testID={`${testIDPrefix}-dashed-border-${tabId}`}
                  />
                  <NavIcon color={foregroundColor} filled id={tabId} size={24} strokeWidth={2} />
                </View>
              ) : (
                <View className={`${buttonSizeClass} items-center justify-center`}>
                  <NavTabCapsule color={foregroundColor} filled id={tabId} isActive isDragPreview />
                </View>
              )}
            </Animated.View>
          );
        }

        if (tabId === 'chat' || tabId === 'more') {
          return (
            <Animated.View
              key={tabId}
              className={itemWrapperClassName}
              layout={slotLayoutTransition}
              onLayout={onLayout}
              style={itemWrapperStyle}
            >
              {isHorizontal ? (
                <NavHorizontalTabButton
                  accessibilityLabel={label}
                  foregroundColor={foregroundColor}
                  hasSlidingPill={hasSlidingPill}
                  isActive={isActive}
                  isDragPreview={false}
                  isDraggingOut={false}
                  isGlassDock={isGlassDock}
                  mutedForegroundColor={mutedForegroundColor}
                  onPress={handlePress}
                  rippleColor={rippleColor}
                  tabId={tabId}
                  testIDPrefix={testIDPrefix}
                />
              ) : (
                <Pressable
                  accessibilityLabel={label}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isActive }}
                  className={`${buttonSizeClass} items-center justify-center rounded-full`}
                  onPress={handlePress}
                  testID={`${testIDPrefix}-tab-${tabId}`}
                >
                  <NavTabCapsule
                    color={isActive ? foregroundColor : mutedForegroundColor}
                    filled={isActive}
                    id={tabId}
                    isActive={isActive}
                  />
                </Pressable>
              )}
            </Animated.View>
          );
        }

        const isDockDragPreview =
          !detached &&
          dragState?.source === 'dock' &&
          dragState.id === tabId &&
          !dragState.draggingOut;

        return (
          <Animated.View
            key={tabId}
            className={detached ? undefined : itemWrapperClassName}
            layout={slotLayoutTransition}
            onLayout={onLayout}
            style={detached ? COLLAPSED_DETACHED_STYLE : itemWrapperStyle}
            testID={detached ? `${testIDPrefix}-detached-${tabId}` : undefined}
          >
            <NavMiddleTabButton
              accessibilityLabel={label}
              buttonSizeClass={buttonSizeClass}
              foregroundColor={foregroundColor}
              hasSlidingPill={hasSlidingPill}
              isActive={isActive}
              isDragPreview={isDockDragPreview}
              isDraggingOut={detached}
              isGlassDock={isGlassDock}
              mutedForegroundColor={mutedForegroundColor}
              onPress={detached ? NOOP : handlePress}
              orientation={orientation}
              rippleColor={rippleColor}
              tabId={tabId}
              testIDPrefix={testIDPrefix}
            />
          </Animated.View>
        );
      })}
    </>
  );
}
