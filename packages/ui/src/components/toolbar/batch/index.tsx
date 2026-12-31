import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Inline } from '@ui/layout/content-stack';
import { toolbarMetrics } from '@ui/layout/toolbar-metrics';
import { duration } from '@ui/motion/tokens';
import { View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type Action = { label: string; onPress: () => void; disabled?: boolean };
export type BatchAction = Action & { id: string };
function Control({
  label,
  onPress,
  disabled,
  destructive,
  testID,
}: { destructive?: boolean; testID?: string } & Action) {
  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={destructive ? undefined : { disabled }}
      className="min-w-0 shrink active:opacity-60 disabled:opacity-40"
      contentClassName="items-center justify-center rounded-full border border-border bg-card px-4 py-3 android:shadow-lg"
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <Typography.Compact
        emphasis="medium"
        tone={destructive ? 'destructive' : undefined}
        numberOfLines={1}
      >
        {label}
      </Typography.Compact>
    </TactilePressable>
  );
}

const shiftIn = FadeInDown.duration(duration.selectionEnter).reduceMotion(ReduceMotion.System);
const shiftOut = FadeOutDown.duration(duration.selectionExit).reduceMotion(ReduceMotion.System);
export function BatchToolbar({
  toggle,
  destructive,
  actions,
  testID,
}: {
  toggle: Action;
  destructive: Action;
  actions?: readonly BatchAction[];
  testID?: string;
}) {
  const insets = useSafeAreaInsets();
  const selectionToolbarGap = toolbarMetrics.selectionGap;
  return (
    <Animated.View
      entering={shiftIn}
      exiting={shiftOut}
      pointerEvents="box-none"
      className="absolute inset-x-0 bottom-0 z-20 px-3"
      style={{
        paddingTop: selectionToolbarGap,
        paddingBottom: Math.max(insets.bottom - 2, selectionToolbarGap),
      }}
    >
      <View
        className="absolute inset-x-0 bottom-0 bg-background/85"
        pointerEvents="none"
        style={{ top: selectionToolbarGap }}
      />
      <Inline gap="compact" justify="between" testID={testID}>
        <Control {...toggle} />
        {actions?.map(({ id, ...action }) => (
          <Control key={id} {...action} testID={`selection-${id}`} />
        ))}
        <Control {...destructive} destructive />
      </Inline>
    </Animated.View>
  );
}
