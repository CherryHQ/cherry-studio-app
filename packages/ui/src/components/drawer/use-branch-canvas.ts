import { useSharedValue, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { getDrawerBranchLayout } from './branch-layout';

/** Measure the stationary clip. Its translated canvas grows by the revealed indentation. */
export function useBranchCanvas(depth: number, offset?: SharedValue<number>) {
  const width = useSharedValue(0);
  const indentation = getDrawerBranchLayout(depth).indentation;
  const canvasStyle = useAnimatedStyle(() => {
    // A shallower sibling must not lose its title's beginning beyond the left viewport edge.
    const shift = Math.min(indentation, offset?.get() ?? 0);
    return {
      // Reflow the title into the revealed indent while keeping its trailing status fixed.
      width: width.get() > 0 ? width.get() + shift : ('100%' as const),
      transform: [{ translateX: -shift }],
    };
  });
  return { width, canvasStyle };
}
