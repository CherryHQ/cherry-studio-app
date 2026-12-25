import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { computeKeyboardLift } from '../keyboard-geometry';

/** Reserve space in flow above the keyboard, accounting for the host's existing bottom inset. */
export function KeyboardSpacer({ bottomInset, testID }: { bottomInset: number; testID?: string }) {
  const { height, progress } = useReanimatedKeyboardAnimation();
  const animatedStyle = useAnimatedStyle(() => ({
    height: computeKeyboardLift(height.get(), progress.get(), bottomInset),
  }));

  return <Animated.View className="shrink-0" style={animatedStyle} testID={testID} />;
}
