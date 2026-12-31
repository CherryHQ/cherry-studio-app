import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { type ReactElement, useEffect, useRef } from 'react';
import { I18nManager, View, type GestureResponderEvent } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { haptics } from '../../../haptics';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { duration, easing, spring } from '../../../motion/tokens';
import { cn } from '../../../utils/cn';
import { MorphSlot } from '../../morph-slot';
import {
  ButtonLabel,
  ButtonRoot,
  type ButtonProps,
  buttonSizeStyles,
  buttonVariantStyles,
} from '../button-root';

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
const ARROW_RETURN_SPRING = {
  ...spring.tactile,
  reduceMotion: ReduceMotion.Never,
} as const;

export function ButtonStatus({
  accessibilityState,
  disabled = false,
  idleTrailingIcon,
  labels,
  onPressIn,
  onPressOut,
  size = 'default',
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

  useEffect(() => {
    if (reducedMotion || disabled || status !== 'idle') {
      arrowOffset.set(0);
    }
  }, [arrowOffset, disabled, reducedMotion, status]);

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
    if (reducedMotion || disabled || status !== 'idle') {
      arrowOffset.set(0);
    } else {
      arrowOffset.set(withSpring(0, ARROW_RETURN_SPRING));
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
  const labelColorClass = buttonVariantStyles[variant].label;
  const iconSizeClass = buttonSizeStyles[size].icon;

  const leadingIcon =
    status === 'success' ? (
      <CheckIcon className={cn(iconSizeClass, labelColorClass)} />
    ) : status === 'error' ? (
      <CircleAlertIcon className={cn(iconSizeClass, labelColorClass)} />
    ) : null;

  const trailingIcon =
    status === 'idle'
      ? (idleTrailingIcon ?? (
          <ChevronRightIcon
            className={cn(iconSizeClass, 'opacity-80', labelColorClass, isRTL && 'rotate-180')}
          />
        ))
      : null;

  return (
    <ButtonRoot
      {...props}
      accessibilityState={{
        ...accessibilityState,
        busy: isPending || accessibilityState?.busy || false,
      }}
      disabled={disabled || isPending}
      loading={isPending}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      size={size}
      variant={variant}
    >
      <MorphSlot slotKey={status} variant="glass-swap">
        <View className="flex-row items-center gap-1.5">
          {leadingIcon}
          <ButtonLabel numberOfLines={1}>{activeLabel}</ButtonLabel>
          {trailingIcon ? (
            <Animated.View style={trailingArrowStyle}>{trailingIcon}</Animated.View>
          ) : null}
        </View>
      </MorphSlot>
    </ButtonRoot>
  );
}

ButtonStatus.displayName = 'Button.Status';
