import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { supportsLiquidGlass } from '../../materials/glass-capability';
import { duration, easing, glassMotion } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { useLiveReducedTransparency } from '../../transparency-preferences';
import { cn } from '../../utils';
import { Button } from '../button';
import { Portal } from '../portal';
import { Surface } from '../surface';
import type {
  ToastController,
  ToastProviderProps,
  ToastShowOptions,
  ToastVariant,
} from './toast.types';

const DEFAULT_TOAST_DURATION = 4000;
const MAX_VISIBLE_TOASTS = 3;
const STACK_OFFSET_STEP = 10;
const EXPANDED_GAP = 10;
const DEFAULT_TOAST_HEIGHT = 52;
const STACK_SCALE_STEP = 0.04;
const STACK_OPACITY_STEP = 0.18;
const FULL_WIDTH_STYLE = { width: '100%' } as const;

const TOAST_ENTER_SPRING = {
  ...glassMotion.toastEnter,
  reduceMotion: ReduceMotion.Never,
} as const;
const TOAST_DISMISS_TIMING = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

type ActiveToast = {
  id: string;
  options: ToastShowOptions;
};

const ToastContext = createContext<ToastController | null>(null);

function ToastVariantIcon({ variant }: { variant: ToastVariant }) {
  switch (variant) {
    case 'success':
      return <CircleCheckIcon className="size-4 shrink-0 text-success" />;
    case 'warning':
      return <TriangleAlertIcon className="size-4 shrink-0 text-warning" />;
    case 'danger':
      return <CircleAlertIcon className="size-4 shrink-0 text-error" />;
    case 'default':
      return null;
  }
}

function ToastItem({
  activeToast,
  expanded,
  expandedOffset,
  onHide,
  onMeasureHeight,
  onToggleExpand,
  placement,
  stackCount,
  stackIndex,
}: {
  activeToast: ActiveToast;
  expanded: boolean;
  expandedOffset: number;
  onHide: (id: string) => void;
  onMeasureHeight: (id: string, height: number) => void;
  onToggleExpand: () => void;
  placement: 'top' | 'bottom';
  stackCount: number;
  stackIndex: number;
}) {
  const { id, options } = activeToast;
  const { actions, dismissLabel, label, variant = 'default' } = options;
  const reducedMotion = useLiveReducedMotion();
  const reducedTransparency = useLiveReducedTransparency();
  const usesNativeLiquidGlass =
    Platform.OS === 'ios' && supportsLiquidGlass() && !reducedTransparency;
  const progress = useSharedValue(reducedMotion ? 1 : 0);
  const stackOffset = useSharedValue(0);
  const stackScale = useSharedValue(1);
  const dragY = useSharedValue(0);

  const isTop = placement === 'top';
  const enterDirection = isTop ? -14 : 14;
  const directionSign = isTop ? 1 : -1;

  useEffect(() => {
    if (reducedMotion) {
      progress.set(1);
      return;
    }

    progress.set(0);
    progress.set(withSpring(1, TOAST_ENTER_SPRING));
  }, [id, progress, reducedMotion]);

  useEffect(() => {
    const nextOffset = expanded
      ? expandedOffset * directionSign
      : stackIndex * STACK_OFFSET_STEP * directionSign;
    const nextScale = expanded ? 1 : Math.max(0.88, 1 - stackIndex * STACK_SCALE_STEP);
    if (reducedMotion) {
      stackOffset.set(nextOffset);
      stackScale.set(nextScale);
    } else {
      stackOffset.set(withSpring(nextOffset, TOAST_ENTER_SPRING));
      stackScale.set(withSpring(nextScale, TOAST_ENTER_SPRING));
    }
  }, [directionSign, expanded, expandedOffset, reducedMotion, stackIndex, stackOffset, stackScale]);

  const dismiss = useCallback(() => onHide(id), [id, onHide]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextHeight = Math.ceil(event.nativeEvent.layout.height);
      if (nextHeight > 0) {
        onMeasureHeight(id, nextHeight);
      }
    },
    [id, onMeasureHeight],
  );

  const swipeGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!reducedMotion)
        .activeOffsetY([-8, 8])
        .failOffsetX([-20, 20])
        .onUpdate((event) => {
          'worklet';
          // Allow dismissing toward the anchored edge with light resistance in the opposite direction.
          const isTowardEdge = isTop ? event.translationY < 0 : event.translationY > 0;
          dragY.set(isTowardEdge ? event.translationY : event.translationY * 0.2);
        })
        .onEnd((event) => {
          'worklet';
          const threshold = glassMotion.toastSwipeThreshold;
          const shouldDismiss = isTop
            ? event.translationY <= -threshold || event.velocityY < -500
            : event.translationY >= threshold || event.velocityY > 500;
          if (shouldDismiss) {
            dragY.set(withTiming(isTop ? -64 : 64, TOAST_DISMISS_TIMING));
            progress.set(
              withTiming(0, TOAST_DISMISS_TIMING, (finished) => {
                'worklet';
                if (finished) {
                  scheduleOnRN(dismiss);
                }
              }),
            );
          } else {
            dragY.set(withSpring(0, TOAST_ENTER_SPRING));
          }
        }),
    [dismiss, dragY, isTop, progress, reducedMotion],
  );

  // UIKit drops UIGlassEffect when an ancestor mounts with low opacity; keep GlassView opaque on iOS 26+.
  const animatedStyle = useAnimatedStyle(() => {
    const value = progress.get();
    const depthOpacity = expanded ? 1 : Math.max(0.45, 1 - stackIndex * STACK_OPACITY_STEP);
    return {
      opacity: usesNativeLiquidGlass ? 1 : value * depthOpacity,
      transform: [
        { translateY: enterDirection * (1 - value) + stackOffset.get() + dragY.get() },
        { scale: (0.94 + 0.06 * value) * stackScale.get() },
      ],
    };
  });

  const innerContentStyle = useAnimatedStyle(() => {
    const value = progress.get();
    const depthOpacity = expanded ? 1 : Math.max(0.45, 1 - stackIndex * STACK_OPACITY_STEP);
    return {
      opacity: usesNativeLiquidGlass ? value * depthOpacity : 1,
    };
  });

  const hasTrailing = Boolean(dismissLabel);
  const hasActions = Boolean(actions && actions.length > 0);
  const isPill = !hasActions && !hasTrailing;
  const canToggleStack = stackCount > 1 && stackIndex === 0;

  const messageContent = (
    <>
      <ToastVariantIcon variant={variant} />
      <Text
        className={cn(
          'text-sm font-medium text-foreground',
          hasActions || hasTrailing ? 'flex-1' : 'text-center',
        )}
      >
        {label}
      </Text>
    </>
  );

  const surfaceContent = (
    <Animated.View
      className={cn('gap-2', isPill ? 'px-4 py-2.5' : 'px-4 py-3')}
      style={usesNativeLiquidGlass ? innerContentStyle : undefined}
    >
      <View className="flex-row items-center gap-2">
        {canToggleStack ? (
          <Pressable
            accessibilityLabel={label}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            className={cn('flex-row items-center gap-2', (hasActions || hasTrailing) && 'flex-1')}
            onPress={onToggleExpand}
          >
            {messageContent}
          </Pressable>
        ) : (
          messageContent
        )}
        {dismissLabel ? (
          <Pressable
            accessibilityLabel={dismissLabel}
            accessibilityRole="button"
            className="size-8 shrink-0 items-center justify-center rounded-full active:bg-secondary"
            hitSlop={8}
            onPress={dismiss}
          >
            <XIcon className="size-4 text-muted-foreground" />
          </Pressable>
        ) : null}
      </View>
      {hasActions && actions ? (
        <View className="flex-row flex-wrap justify-end gap-2">
          {actions.map((action, index) => (
            <Button
              key={action.label}
              onPress={() => {
                onHide(id);
                action.onPress();
              }}
              shape="pill"
              size="sm"
              touchTarget="control"
              variant={index === 0 ? 'default' : 'ghost'}
            >
              {action.label}
            </Button>
          ))}
        </View>
      ) : null}
    </Animated.View>
  );

  return (
    <View
      className={cn(
        'absolute right-4 left-4',
        isTop ? 'top-0' : 'bottom-0',
        isPill && 'items-center',
      )}
      onLayout={handleLayout}
      pointerEvents="box-none"
      style={{ zIndex: stackCount - stackIndex }}
    >
      <GestureDetector gesture={swipeGesture}>
        <Animated.View
          accessibilityLiveRegion={stackIndex === 0 ? 'polite' : 'none'}
          className={cn(
            isPill ? 'max-w-full rounded-full' : 'w-full rounded-2xl',
            'shadow-md shadow-constant-black/10 dark:shadow-constant-black/50',
          )}
          style={animatedStyle}
        >
          <Surface
            backdropSampling="active"
            className={cn(isPill ? 'max-w-full rounded-full' : 'w-full rounded-2xl', 'shadow-none')}
            shape={isPill ? 'pill' : 'rounded'}
            style={isPill ? undefined : FULL_WIDTH_STYLE}
            tone="popover"
          >
            {surfaceContent}
          </Surface>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

function ToastStackGroup({
  expanded,
  heightsById,
  items,
  onHide,
  onMeasureHeight,
  onToggleExpand,
  placement,
}: {
  expanded: boolean;
  heightsById: Record<string, number>;
  items: readonly ActiveToast[];
  onHide: (id: string) => void;
  onMeasureHeight: (id: string, height: number) => void;
  onToggleExpand: () => void;
  placement: 'top' | 'bottom';
}) {
  const { bottom, top } = useSafeAreaInsets();
  const isExpanded = expanded && items.length > 1;
  const maxBottomOffset = items.reduce(
    (max, item) => Math.max(max, item.options.bottomOffset ?? 0),
    0,
  );

  const offsetsByIndex: number[] = [];
  let running = 0;
  for (let i = 0; i < items.length; i += 1) {
    offsetsByIndex.push(running);
    running += (heightsById[items[i].id] ?? DEFAULT_TOAST_HEIGHT) + EXPANDED_GAP;
  }

  // Render oldest first so index 0 (newest) is last in tree order and always paints on top.
  const ordered = items.map((item, stackIndex) => ({ item, stackIndex })).toReversed();
  const stackNodes = ordered.map(({ item, stackIndex }) => (
    <ToastItem
      activeToast={item}
      expanded={isExpanded}
      expandedOffset={offsetsByIndex[stackIndex] ?? 0}
      key={item.id}
      onHide={onHide}
      onMeasureHeight={onMeasureHeight}
      onToggleExpand={onToggleExpand}
      placement={placement}
      stackCount={items.length}
      stackIndex={stackIndex}
    />
  ));

  if (placement === 'bottom') {
    return (
      <KeyboardStickyView
        offset={{ opened: bottom }}
        pointerEvents="box-none"
        style={[StyleSheet.absoluteFill, { bottom: maxBottomOffset }]}
      >
        <View
          className="w-full max-w-sm flex-1 justify-end self-center"
          pointerEvents="box-none"
          style={{ marginBottom: Math.max(bottom, 16) }}
        >
          <View className="relative w-full" pointerEvents="box-none">
            {stackNodes}
          </View>
        </View>
      </KeyboardStickyView>
    );
  }

  return (
    <View
      className="w-full max-w-sm self-center"
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, { marginTop: top + 8 }]}
    >
      <View className="relative w-full" pointerEvents="box-none">
        {stackNodes}
      </View>
    </View>
  );
}

export function ToastProvider({ children }: ToastProviderProps) {
  const [activeToasts, setActiveToasts] = useState<ActiveToast[]>([]);
  const [heightsById, setHeightsById] = useState<Record<string, number>>({});
  const [expanded, setExpanded] = useState(false);
  const nextIdRef = useRef(0);
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const clearTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const hide = useCallback(
    (id: string) => {
      clearTimer(id);
      setActiveToasts((prev) => prev.filter((item) => item.id !== id));
      setHeightsById((prev) => {
        if (!(id in prev)) return prev;
        const { [id]: _removed, ...rest } = prev;
        return rest;
      });
    },
    [clearTimer],
  );

  const measureHeight = useCallback((id: string, height: number) => {
    setHeightsById((prev) => (prev[id] === height ? prev : { ...prev, [id]: height }));
  }, []);

  const toggleExpand = useCallback(() => {
    setExpanded((current) => !current);
  }, []);

  const show = useCallback(
    ({ duration: toastDuration = DEFAULT_TOAST_DURATION, ...options }: ToastShowOptions) => {
      nextIdRef.current += 1;
      const id = `toast-${nextIdRef.current}`;
      const placement = options.placement ?? 'top';

      setActiveToasts((prev) => {
        // Deduplicate identical rapid messages within the same placement group.
        const filtered = prev.filter((item) => {
          const itemPlacement = item.options.placement ?? 'top';
          const isDuplicate =
            itemPlacement === placement &&
            item.options.label === options.label &&
            item.options.variant === options.variant;
          if (isDuplicate) {
            clearTimer(item.id);
          }
          return !isDuplicate;
        });

        const sameGroup: ActiveToast[] = [{ id, options }];
        const otherGroup: ActiveToast[] = [];
        for (const item of filtered) {
          if ((item.options.placement ?? 'top') === placement) {
            sameGroup.push(item);
          } else {
            otherGroup.push(item);
          }
        }
        const evicted = sameGroup.slice(MAX_VISIBLE_TOASTS);
        for (const item of evicted) {
          clearTimer(item.id);
        }
        return [...sameGroup.slice(0, MAX_VISIBLE_TOASTS), ...otherGroup];
      });

      if (toastDuration > 0 && Number.isFinite(toastDuration)) {
        const timer = setTimeout(() => {
          timersRef.current.delete(id);
          setActiveToasts((prev) => prev.filter((item) => item.id !== id));
          setHeightsById((prev) => {
            if (!(id in prev)) return prev;
            const { [id]: _removed, ...rest } = prev;
            return rest;
          });
        }, toastDuration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [clearTimer],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const topToasts = useMemo(
    () => activeToasts.filter((item) => (item.options.placement ?? 'top') === 'top'),
    [activeToasts],
  );
  const bottomToasts = useMemo(
    () => activeToasts.filter((item) => item.options.placement === 'bottom'),
    [activeToasts],
  );

  const controller = useMemo<ToastController>(() => ({ show, hide }), [hide, show]);

  return (
    <ToastContext value={controller}>
      {children}
      {activeToasts.length > 0 ? (
        <Portal name="cherry-toast">
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            {topToasts.length > 0 ? (
              <ToastStackGroup
                expanded={expanded}
                heightsById={heightsById}
                items={topToasts}
                onHide={hide}
                onMeasureHeight={measureHeight}
                onToggleExpand={toggleExpand}
                placement="top"
              />
            ) : null}
            {bottomToasts.length > 0 ? (
              <ToastStackGroup
                expanded={expanded}
                heightsById={heightsById}
                items={bottomToasts}
                onHide={hide}
                onMeasureHeight={measureHeight}
                onToggleExpand={toggleExpand}
                placement="bottom"
              />
            ) : null}
          </View>
        </Portal>
      ) : null}
    </ToastContext>
  );
}

export function useToast() {
  const toast = use(ToastContext);

  if (!toast) {
    throw new Error('useToast must be used within Toast.Provider');
  }

  return { toast };
}

export const Toast = {
  Provider: ToastProvider,
};
