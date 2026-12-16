import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { type ReactElement, useEffect, useRef } from 'react';
import { I18nManager, Text, View, type GestureResponderEvent } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { haptics } from '../../haptics';
import { duration, easing, spring } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils';
import { MorphSlot } from '../morph-slot';
import { Button, type ButtonProps } from './button';

export type ButtonStatusValue = 'idle' | 'pending' | 'success' | 'error';

export type ButtonStatusLabels = {
  error?: string;
  idle: string;
  pending: string;
  success: string;
};

export type ButtonStatusProps = Omit<ButtonProps, 'children' | 'icon' | 'loading'> & {
  idleTrailingIcon?: ReactElement<{ className?: string }>;
  labels: ButtonStatusLabels;
  status: ButtonStatusValue;
};

const ARROW_NUDGE_TIMING = {
  duration: duration.instant,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

export function ButtonStatus({
  accessibilityState,
  disabled = false,
  idleTrailingIcon,
  labels,
  onPressIn,
  onPressOut,
  status,
  variant = 'default',
  ...props
}: ButtonStatusProps) {
  const reducedMotion = useLiveReducedMotion();
  const isRTL = I18nManager.isRTL;
  const previousStatusRef = useRef<ButtonStatusValue>(status);
  const arrowOffset = useSharedValue(0);

  useEffect(() => {
    const prev = previousStatusRef.current;
    if (prev === status) return;
    previousStatusRef.current = status;

    if (status === 'success') {
      haptics.success();
    } else if (status === 'error') {
      haptics.error();
    }
  }, [status]);

  const trailingArrowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: arrowOffset.get() }],
  }));

  const handlePressIn = (event: GestureResponderEvent) => {
    if (!reducedMotion && status === 'idle' && !disabled) {
      arrowOffset.set(withTiming(isRTL ? 2.5 : -2.5, ARROW_NUDGE_TIMING));
    }
    onPressIn?.(event);
  };

  const handlePressOut = (event: GestureResponderEvent) => {
    if (!reducedMotion) {
      arrowOffset.set(withSpring(0, spring.tactile));
    }
    onPressOut?.(event);
  };

  const activeLabel =
    status === 'pending'
      ? labels.pending
      : status === 'success'
        ? labels.success
        : status === 'error'
          ? (labels.error ?? labels.idle)
          : labels.idle;

  const isPending = status === 'pending';
  const labelColorClass =
    variant === 'default'
      ? 'text-background'
      : variant === 'destructive'
        ? 'text-destructive-foreground'
        : 'text-foreground';

  const leadingIcon =
    status === 'success' ? (
      <CheckIcon className={cn('size-4', labelColorClass)} />
    ) : status === 'error' ? (
      <CircleAlertIcon className={cn('size-4', labelColorClass)} />
    ) : null;

  const trailingIcon =
    status === 'idle'
      ? (idleTrailingIcon ?? (
          <ChevronRightIcon
            className={cn('size-4 opacity-80', labelColorClass, isRTL && 'rotate-180')}
          />
        ))
      : null;

  return (
    <Button
      {...props}
      accessibilityState={{
        ...accessibilityState,
        busy: isPending || accessibilityState?.busy || false,
      }}
      disabled={disabled || isPending}
      loading={isPending}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      variant={variant}
    >
      <MorphSlot slotKey={status}>
        <View className="flex-row items-center gap-1.5">
          {leadingIcon}
          <Text className={cn('font-medium text-sm', labelColorClass)} numberOfLines={1}>
            {activeLabel}
          </Text>
          {trailingIcon ? (
            <Animated.View style={trailingArrowStyle}>{trailingIcon}</Animated.View>
          ) : null}
        </View>
      </MorphSlot>
    </Button>
  );
}

ButtonStatus.displayName = 'Button.Status';
