import { useTactilePress } from '@ui/components/button/use-tactile-press';
import { DrawerPressable } from '@ui/components/drawer/pressable';
import { Surface } from '@ui/components/surface';
import { Typography } from '@ui/components/typography';
import { avatarMetrics } from '@ui/layout/avatar-metrics';
import { useAmbientMotion, useLiveReducedMotion } from '@ui/motion-preferences';
import { pressMotion } from '@ui/motion/tokens';
import { GestureTouchBarrier } from '@ui/utils/gesture-touch-barrier';
import {
  type ComponentType,
  type PropsWithChildren,
  type ReactNode,
  useEffect,
  useState,
} from 'react';
import { Pressable, View, type ViewProps } from 'react-native';
import Animated from 'react-native-reanimated';

import type { AvatarRingProps } from '../avatar-ring';

export type AvatarTriggerProps = PropsWithChildren<{
  active?: boolean;
  ring?: ComponentType<Omit<AvatarRingProps, 'artwork'>>;
  ratios?: readonly number[];
  variant?: 'avatar' | 'dock';
}>;

const noRatios: readonly number[] = [];
const dockIconClass = 'size-11 android:size-12 items-center justify-center';

function Trigger({
  active = true,
  children,
  ring: Ring,
  ratios = noRatios,
  variant,
}: AvatarTriggerProps) {
  const reducedMotion = useLiveReducedMotion();
  const ringActive = useAmbientMotion(active);
  // Frame 0 renders the artwork. Each remaining frame shows one measurement.
  const [activeIndex, setActiveIndex] = useState(0);
  const frameCount = ratios.length + 1;
  const rotating = Boolean(Ring && ringActive && ratios.length);
  if (!rotating && activeIndex !== 0) setActiveIndex(0);
  const index = activeIndex % frameCount;

  useEffect(() => {
    if (!rotating) return;
    const timer = setTimeout(
      () => setActiveIndex((current) => (current + 1) % frameCount),
      index === 0 ? 4000 : 3000,
    );
    return () => clearTimeout(timer);
  }, [frameCount, index, rotating]);

  const ratio = reducedMotion ? ratios[0] : ratios[index - 1];

  const inDock = variant === 'dock';
  const face = (
    <View className={inDock ? dockIconClass : 'size-11 items-center justify-center'}>
      {Ring ? (
        <Ring active={ringActive} ratio={ratio} size={inDock ? avatarMetrics.menu.ring : undefined}>
          {children}
        </Ring>
      ) : (
        children
      )}
    </View>
  );
  return Ring || inDock ? (
    face
  ) : (
    <Surface interactive shape="circle">
      {face}
    </Surface>
  );
}

function Action({
  children,
  accessibilityLabel,
  onPress,
  disabled = false,
  testID,
}: PropsWithChildren<{
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}>) {
  return (
    <GestureTouchBarrier>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        className="active:opacity-60 disabled:opacity-40"
        disabled={disabled}
        onPress={onPress}
        testID={testID}
      >
        <Trigger active={false}>{children}</Trigger>
      </Pressable>
    </GestureTouchBarrier>
  );
}

// ActionMenu also reads the label and capture handler from its direct child on Android.
function Target({
  size,
  ...rest
}: Pick<ViewProps, 'children' | 'accessibilityLabel' | 'onStartShouldSetResponderCapture'> & {
  size?: number;
}) {
  return (
    <View
      {...rest}
      accessibilityRole="button"
      style={size === undefined ? undefined : { height: size, width: size }}
    />
  );
}

function Row({
  avatar,
  label,
  description,
  action,
  hint,
  onPress,
}: {
  avatar: ReactNode;
  label: ReactNode;
  description?: ReactNode;
  action: ReactNode;
  hint: string;
  onPress: () => void;
}) {
  return (
    <View className="flex-row items-center gap-3 px-4 py-3">
      <Pressable
        accessibilityHint={hint}
        accessibilityRole="button"
        className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
        onPress={onPress}
      >
        {avatar}
        <View className="min-w-0 flex-1">
          {label}
          {typeof description === 'string' ? (
            <Typography.Description numberOfLines={1}>{description}</Typography.Description>
          ) : (
            description
          )}
        </View>
      </Pressable>
      {action}
    </View>
  );
}

function CapsuleDivider() {
  return (
    <View
      accessibilityElementsHidden
      className="h-4 w-px bg-border-subtle"
      importantForAccessibility="no"
      pointerEvents="none"
    />
  );
}

function CapsuleButton({
  accessibilityLabel,
  children,
  disabled = false,
  onPress,
  selected,
  testID,
  variant = 'avatar',
}: PropsWithChildren<{
  accessibilityLabel: string;
  disabled?: boolean;
  onPress: () => void;
  selected?: boolean;
  testID?: string;
  variant?: 'avatar' | 'label' | 'icon';
}>) {
  const isLabel = variant === 'label';
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    disabled,
    scaleTo: pressMotion.subtleScale,
  });

  return (
    <>
      {variant === 'avatar' ? null : <CapsuleDivider />}
      <DrawerPressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled, selected }}
        disabled={disabled}
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        testID={testID}
        variant={isLabel ? 'dockSegment' : 'row'}
      >
        <Animated.View
          className={
            isLabel
              ? 'min-h-11 android:min-h-12 flex-row items-center justify-center gap-1 px-2'
              : dockIconClass
          }
          style={animatedStyle}
        >
          {children}
        </Animated.View>
      </DrawerPressable>
    </>
  );
}

/** Keep the menu anchor and each action separate inside a single floating surface. */
function Capsule({ children }: PropsWithChildren) {
  return (
    <View className="min-w-0 shrink">
      <Surface interactive shape="pill" tone="chrome">
        <View className="min-h-11 android:min-h-12 flex-row items-center">{children}</View>
      </Surface>
    </View>
  );
}

export const AvatarTrigger = Object.assign(Trigger, {
  Action,
  Capsule,
  CapsuleButton,
  Target,
  Row,
});
