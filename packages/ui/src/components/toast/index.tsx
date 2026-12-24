import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { duration, easing } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils';
import { Button } from '../button';
import { Portal } from '../portal';
import type {
  ToastController,
  ToastProviderProps,
  ToastShowOptions,
  ToastVariant,
} from './toast.types';

const DEFAULT_TOAST_DURATION = 4000;
const TOAST_ENTER_CONFIG = {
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
  onHide,
}: {
  activeToast: ActiveToast;
  onHide: (id: string) => void;
}) {
  const { id, options } = activeToast;
  const {
    actions,
    bottomOffset = 0,
    dismissLabel,
    label,
    placement = 'top',
    variant = 'default',
  } = options;
  const reducedMotion = useLiveReducedMotion();
  const { bottom, top } = useSafeAreaInsets();
  const progress = useSharedValue(reducedMotion ? 1 : 0);

  useEffect(() => {
    if (reducedMotion) {
      progress.set(1);
      return;
    }

    progress.set(0);
    progress.set(withTiming(1, TOAST_ENTER_CONFIG));
  }, [id, progress, reducedMotion]);

  const enterDirection = placement === 'top' ? -10 : 10;
  const animatedStyle = useAnimatedStyle(() => {
    const value = progress.get();
    return {
      opacity: value,
      transform: [{ translateY: enterDirection * (1 - value) }],
    };
  });

  const hasTrailing = Boolean(dismissLabel);
  const hasActions = Boolean(actions && actions.length > 0);
  const isPill = !hasActions && !hasTrailing;

  const card = (
    <Animated.View
      accessibilityLiveRegion="polite"
      className={cn(
        'border-continuous border border-border-subtle bg-popover shadow-md shadow-constant-black/10 dark:shadow-constant-black/50',
        isPill ? 'max-w-full self-center rounded-full' : 'w-full rounded-2xl',
      )}
      style={animatedStyle}
    >
      <View
        className={cn(
          'gap-2 overflow-hidden border-continuous dark:bg-secondary',
          isPill ? 'rounded-full px-4 py-2.5' : 'rounded-2xl px-4 py-3',
        )}
      >
        <View className="flex-row items-center gap-2">
          <ToastVariantIcon variant={variant} />
          <Text
            className={cn(
              'text-sm font-medium text-foreground',
              hasActions || hasTrailing ? 'flex-1' : 'text-center',
            )}
          >
            {label}
          </Text>
          {dismissLabel ? (
            <Pressable
              accessibilityLabel={dismissLabel}
              accessibilityRole="button"
              className="size-8 shrink-0 items-center justify-center rounded-full active:bg-secondary"
              hitSlop={8}
              onPress={() => onHide(id)}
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
      </View>
    </Animated.View>
  );

  if (placement === 'bottom') {
    return (
      <KeyboardStickyView
        offset={{ opened: bottom }}
        pointerEvents="box-none"
        style={[StyleSheet.absoluteFill, { bottom: bottomOffset }]}
      >
        <View
          className="w-full max-w-sm flex-1 justify-end self-center px-4"
          pointerEvents="box-none"
          style={{ paddingBottom: Math.max(bottom, 16) }}
        >
          {card}
        </View>
      </KeyboardStickyView>
    );
  }

  return (
    <View
      className="w-full max-w-sm flex-1 self-center px-4"
      pointerEvents="box-none"
      style={{ paddingTop: top + 8 }}
    >
      {card}
    </View>
  );
}

export function ToastProvider({ children }: ToastProviderProps) {
  const [activeToasts, setActiveToasts] = useState<ActiveToast[]>([]);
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
    },
    [clearTimer],
  );

  const show = useCallback(
    ({ duration: toastDuration = DEFAULT_TOAST_DURATION, ...options }: ToastShowOptions) => {
      nextIdRef.current += 1;
      const id = `toast-${nextIdRef.current}`;

      setActiveToasts((prev) => {
        for (const existing of prev) {
          clearTimer(existing.id);
        }
        return [{ id, options }];
      });

      if (toastDuration > 0 && Number.isFinite(toastDuration)) {
        const timer = setTimeout(() => {
          timersRef.current.delete(id);
          setActiveToasts((prev) => prev.filter((item) => item.id !== id));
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

  const controller = useMemo<ToastController>(() => ({ show, hide }), [hide, show]);

  return (
    <ToastContext value={controller}>
      {children}
      {activeToasts.length > 0 ? (
        <Portal name="cherry-toast">
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            {activeToasts.map((item) => (
              <ToastItem activeToast={item} key={item.id} onHide={hide} />
            ))}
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

export type {
  ToastController,
  ToastProviderProps,
  ToastShowOptions,
  ToastVariant,
} from './toast.types';
