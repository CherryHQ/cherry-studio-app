import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import { useEffect, type PropsWithChildren } from 'react';
import { View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useAmbientMotion } from '../../motion-preferences';
import { ambientMotion, easing } from '../../motion/tokens';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

type Control = 'agent' | 'waiting' | 'user' | 'paused';

/** One opacity track, with a static outline when motion is reduced. */
function ActivityLight({ frame }: { frame: boolean }) {
  const animate = useAmbientMotion(true);
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.set(
      animate
        ? withRepeat(
            withTiming(0.44, { duration: ambientMotion.pulseDuration, easing: easing.inOut }),
            -1,
            true,
          )
        : 1,
    );
    return () => cancelAnimation(opacity);
  }, [animate, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      style={style}
      className={frame ? 'absolute inset-0 border-2 border-info' : 'size-2 rounded-full bg-info'}
    />
  );
}

/** Keep the web surface mounted while the user takes or relinquishes control. */
export function WebStage({ control, children }: PropsWithChildren<{ control: Control }>) {
  const locked = control !== 'user';
  return (
    <View className="flex-1 overflow-hidden">
      <View
        className="flex-1"
        pointerEvents={locked ? 'none' : 'auto'}
        accessibilityElementsHidden={locked}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      {control === 'agent' ? <ActivityLight frame /> : null}
    </View>
  );
}

/** A compact, non-modal web task entry. The host owns its live destination. */
export function WebActivity({
  control,
  site,
  status,
  onPress,
  testID,
}: {
  control: Control;
  site: string;
  status: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <TactilePressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={status + ', ' + site}
      onPress={onPress}
      contentClassName="min-h-12 max-w-full flex-row items-center gap-2 rounded-full border border-info-border bg-info-subtle px-4 py-1"
    >
      <Glyph icon={GlobeIcon} size="inline" tone="link" />
      <View className="min-w-0 shrink">
        <Typography.Caption numberOfLines={1} emphasis="medium">
          {status}
        </Typography.Caption>
        <Typography.Caption numberOfLines={1} tone="muted" ellipsizeMode="middle">
          {site}
        </Typography.Caption>
      </View>
      {control === 'agent' ? (
        <ActivityLight frame={false} />
      ) : (
        <View
          className={
            control === 'waiting'
              ? 'size-2 rounded-full bg-warning'
              : 'size-2 rounded-full bg-foreground'
          }
        />
      )}
    </TactilePressable>
  );
}
