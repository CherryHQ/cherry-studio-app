import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';

import { computeKeyboardLift } from '../keyboard-geometry';

/** Reserve space in flow above the keyboard, accounting for the host's existing bottom inset. */
export function KeyboardSpacer({ bottomInset, testID }: { bottomInset: number; testID?: string }) {
  const { height, progress } = useReanimatedKeyboardAnimation();
  const animatedStyle = useAnimatedStyle(() => ({
    height: computeKeyboardLift(height.get(), progress.get(), bottomInset),
  }));

  return <Animated.View className="shrink-0" style={animatedStyle} testID={testID} />;
}

/** A native scroll host needs the actual viewport to follow its end. The dock already includes the
 * keyboard lift, so resize the remaining space once without applying another keyboard animation. */
export function DockSpacer({ height }: { height: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ height: height.get() }));
  return <Animated.View className="shrink-0" style={style} />;
}
