import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { useLayoutEffect, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { haptics } from '../../haptics';
import { Inline, ContentStack } from '../../layout/content-stack';
import { useLiveReducedMotion } from '../../motion-preferences';
import { duration, easing, spring } from '../../motion/tokens';
import { Spinner } from '../loading/spinner';
import { TactilePressable } from '../tactile-pressable';
import { Glyph } from '../typography/glyph';

export type DisclosureTitleProps = {
  expanded: boolean;
  renderAvatar: (size: number) => ReactNode;
  label: string;
  hint: string;
  onToggle?: () => void;
  pending?: boolean;
  pendingLabel?: string;
  pendingTestID?: string;
  testID?: string;
};

export function DisclosureTitle({
  expanded,
  renderAvatar,
  label,
  hint,
  onToggle,
  pending = false,
  pendingLabel,
  pendingTestID,
  testID,
}: DisclosureTitleProps) {
  const reducedMotion = useLiveReducedMotion();
  const chevronRotation = useSharedValue(expanded ? 180 : 0);
  const syncOpacity = useSharedValue(pending ? 1 : 0);

  useLayoutEffect(() => {
    const targetRotation = expanded ? 180 : 0;
    chevronRotation.set(
      reducedMotion
        ? targetRotation
        : withSpring(targetRotation, { ...spring.tactile, reduceMotion: ReduceMotion.Never }),
    );
  }, [chevronRotation, expanded, reducedMotion]);

  useLayoutEffect(() => {
    const targetOpacity = pending ? 1 : 0;
    syncOpacity.set(
      reducedMotion
        ? targetOpacity
        : withTiming(targetOpacity, {
            duration: duration.fast,
            easing: easing.settle,
            reduceMotion: ReduceMotion.Never,
          }),
    );
  }, [pending, reducedMotion, syncOpacity]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${chevronRotation.get()}deg` }],
  }));

  const syncSubtitleStyle = useAnimatedStyle(() => ({
    opacity: syncOpacity.get(),
  }));

  const titleRow = (
    <Inline gap="snug" justify="center">
      {renderAvatar(20)}
      <Text className="max-w-44 shrink text-base font-semibold text-foreground" numberOfLines={1}>
        {label}
      </Text>
      {onToggle ? (
        <Animated.View pointerEvents="none" style={chevronStyle}>
          <Glyph icon={ChevronDownIcon} tone="muted" />
        </Animated.View>
      ) : null}
    </Inline>
  );

  const handlePress = () => {
    haptics.selection();
    onToggle?.();
  };

  return (
    <ContentStack align="center" justify="center">
      {onToggle ? (
        <TactilePressable
          accessibilityHint={hint}
          accessibilityLabel={label}
          accessibilityRole="button"
          accessibilityState={{ expanded: expanded }}
          className="items-center justify-center rounded-full px-2 py-1 active:opacity-70"
          hitSlop={8}
          onPress={handlePress}
          testID={testID}
        >
          {titleRow}
        </TactilePressable>
      ) : (
        <View
          accessibilityLabel={label}
          className="items-center justify-center px-2 py-1"
          testID={testID}
        >
          {titleRow}
        </View>
      )}
      {pending && pendingLabel ? (
        <Animated.View
          className="flex-row items-center gap-1"
          pointerEvents="none"
          style={syncSubtitleStyle}
          testID={pendingTestID}
        >
          <Spinner accessibilityLabel={pendingLabel} size="sm" />
          <Text className="text-[11px] leading-3.5 text-muted-foreground" numberOfLines={1}>
            {pendingLabel}
          </Text>
        </Animated.View>
      ) : null}
    </ContentStack>
  );
}
