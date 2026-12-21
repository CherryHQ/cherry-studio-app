import { type ReactNode, useEffect } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { supportsLiquidGlass } from '../../materials/glass-capability';
import { duration, easing, glassMotion } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { useLiveReducedTransparency } from '../../transparency-preferences';
import { cn } from '../../utils';
import { Portal } from '../portal';
import { usePortalBackgroundIsolation } from '../portal/portal-accessibility';
import { Surface } from '../surface';

export type ModalOverlayProps = {
  children: ReactNode;
  contentClassName?: string;
  name: string;
  onOpenChange: (isOpen: boolean) => void;
  open: boolean;
  testID?: string;
};

const MODAL_FADE_CONFIG = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;
const MODAL_ENTER_SPRING = {
  ...glassMotion.popupEnter,
  reduceMotion: ReduceMotion.Never,
} as const;
const MODAL_SURFACE_STYLE = { flexShrink: 1, maxHeight: '100%', width: '100%' } as const;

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
  const reducedTransparency = useLiveReducedTransparency();
  const usesNativeLiquidGlass =
    Platform.OS === 'ios' && supportsLiquidGlass() && !reducedTransparency;
  const backdropProgress = useSharedValue(open ? 1 : 0);
  const scaleProgress = useSharedValue(open ? 1 : 0);
  usePortalBackgroundIsolation(open);

  useEffect(() => {
    if (!open) {
      backdropProgress.set(0);
      scaleProgress.set(0);
      return;
    }

    if (reducedMotion) {
      backdropProgress.set(1);
      scaleProgress.set(1);
      return;
    }

    backdropProgress.set(0);
    scaleProgress.set(0);
    backdropProgress.set(withTiming(1, MODAL_FADE_CONFIG));
    scaleProgress.set(withSpring(1, MODAL_ENTER_SPRING));
  }, [backdropProgress, open, reducedMotion, scaleProgress]);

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
    opacity: backdropProgress.get(),
  }));

  // UIKit drops UIGlassEffect when an ancestor mounts with low opacity; keep GlassView opaque while opening.
  const cardStyle = useAnimatedStyle(() => {
    const scaleValue = scaleProgress.get();
    return {
      opacity: usesNativeLiquidGlass ? 1 : backdropProgress.get(),
      transform: [{ scale: 0.94 + 0.06 * scaleValue }],
    };
  });

  const innerContentStyle = useAnimatedStyle(() => ({
    opacity: backdropProgress.get(),
  }));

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
              'max-h-full w-full max-w-sm self-center rounded-3xl border-continuous shadow-lg shadow-constant-black/15 dark:shadow-constant-black/60',
              contentClassName,
            )}
            style={cardStyle}
          >
            <Surface
              backdropSampling="active"
              className="max-h-full rounded-3xl border-continuous"
              material="tinted"
              shape="card"
              style={MODAL_SURFACE_STYLE}
              tone="popover"
            >
              <Animated.View className="max-h-full shrink" style={innerContentStyle}>
                {children}
              </Animated.View>
            </Surface>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Portal>
  );
}
