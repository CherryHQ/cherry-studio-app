import { type ReactNode, useEffect } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { duration, easing } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils';
import { Portal } from '../portal';
import { usePortalBackgroundIsolation } from '../portal/portal-accessibility';

export type ModalOverlayProps = {
  children: ReactNode;
  contentClassName?: string;
  name: string;
  onOpenChange: (isOpen: boolean) => void;
  open: boolean;
  testID?: string;
};

const MODAL_ENTER_CONFIG = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

/** Shared centered modal overlay with elevated light/dark surface and keyboard avoidance. */
export function ModalOverlay({
  children,
  contentClassName,
  name,
  onOpenChange,
  open,
  testID,
}: ModalOverlayProps) {
  const reducedMotion = useLiveReducedMotion();
  const progress = useSharedValue(open ? 1 : 0);
  usePortalBackgroundIsolation(open);

  useEffect(() => {
    if (!open) {
      progress.set(0);
      return;
    }

    if (reducedMotion) {
      progress.set(1);
      return;
    }

    progress.set(0);
    progress.set(withTiming(1, MODAL_ENTER_CONFIG));
  }, [open, progress, reducedMotion]);

  useEffect(() => {
    if (!open || Platform.OS !== 'android') {
      return;
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onOpenChange(false);
      return true;
    });

    return () => {
      subscription.remove();
    };
  }, [onOpenChange, open]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
  }));

  const cardStyle = useAnimatedStyle(() => {
    const value = progress.get();
    return {
      opacity: value,
      transform: [{ scale: 0.95 + 0.05 * value }],
    };
  });

  if (!open) {
    return null;
  }

  return (
    <Portal name={name}>
      <View
        accessibilityViewIsModal
        onAccessibilityEscape={() => onOpenChange(false)}
        style={StyleSheet.absoluteFill}
        testID={testID}
      >
        <Animated.View
          className="bg-scrim"
          pointerEvents="auto"
          style={[StyleSheet.absoluteFill, backdropStyle]}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          className="flex-1 justify-center px-5"
          pointerEvents="box-none"
        >
          <Animated.View
            className={cn(
              'max-h-full w-full max-w-sm self-center rounded-3xl border-continuous border border-border-subtle bg-popover shadow-lg shadow-constant-black/15 dark:shadow-constant-black/60',
              contentClassName,
            )}
            style={cardStyle}
          >
            <View className="max-h-full overflow-hidden rounded-3xl border-continuous dark:bg-secondary">
              {children}
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Portal>
  );
}
