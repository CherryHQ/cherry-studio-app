import type { ReactNode } from 'react';
import { View, Pressable } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
} from 'react-native-reanimated';

import { edgePanelInsets } from '../../layout/edge-panel';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { BackgroundPressExclusion } from '../background-press';
import { DirectoryList } from './directory-list';
import { DirectoryPanel } from './directory-panel';
import {
  getFisheyeTickMetrics,
  resolveTurnDirectoryTickCount,
  TICK_MAX_WIDTH,
  TICK_WIDTH_STYLE,
  TRIGGER_TICKS,
  MAX_TRIGGER_TICKS,
} from './turn-metrics';
import type { useTurnDirectory } from './use-turn-directory';

function FisheyeTick({
  testID,
  count,
  index,
  scrollProgress,
}: {
  testID: string;
  count: number;
  index: number;
  scrollProgress: SharedValue<number>;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const { opacity, scaleY, width } = getFisheyeTickMetrics(scrollProgress.get(), index, count);
    return {
      opacity,
      transform: [{ translateX: TICK_MAX_WIDTH - width }, { scaleY }],
    };
  });

  return (
    <View className="h-0.5 overflow-hidden rounded-r-full" style={TICK_WIDTH_STYLE}>
      <Animated.View
        className="h-0.5 rounded-full bg-foreground"
        style={[TICK_WIDTH_STYLE, animatedStyle]}
        testID={testID}
      />
    </View>
  );
}

export type TurnDirectoryProps = {
  children: ReactNode;
  controller: ReturnType<typeof useTurnDirectory>;
  title: string;
  idPrefix?: string;
  bottomAccessoryHeight: SharedValue<number>;
  contentBottomInset: number;
  contentTopInset: number;
  dockLift?: SharedValue<number>;
  keyboardOffset: number;

  turnCount?: number;
};
function Frame({
  children,
  controller,
  title,
  idPrefix = 'turn-directory',
  bottomAccessoryHeight,
  contentBottomInset,
  contentTopInset,
  dockLift,
  keyboardOffset,
  turnCount,
}: TurnDirectoryProps) {
  const { open, close, isOpen, hasExited, motion, scrollProgress } = controller;
  const tickCount = resolveTurnDirectoryTickCount(turnCount);
  const { onLayout, width: containerWidth } = useLayoutWidth();
  const { height, progress } = useReanimatedKeyboardAnimation();
  const { triggerRightInset, panelRightInset, top, bottom } = edgePanelInsets(
    containerWidth,
    contentTopInset,
    contentBottomInset,
  );
  const position = useAnimatedStyle(() => ({
    transform: [
      {
        translateY:
          -(
            bottomAccessoryHeight.get() +
            (dockLift?.get() ?? Math.max(0, -height.get() - progress.get() * keyboardOffset))
          ) / 2,
      },
    ],
  }));
  const panelMotion = useAnimatedStyle(() => ({
    opacity: interpolate(motion.get(), [0, 0.25, 1], [0, 1, 1], Extrapolation.CLAMP),
    transform: [
      { translateX: interpolate(motion.get(), [0, 1], [24, 0]) },
      { scale: interpolate(motion.get(), [0, 1], [0.86, 1]) },
    ],
  }));
  const triggerMotion = useAnimatedStyle(() => ({
    opacity: interpolate(motion.get(), [0, 0.25, 1], [1, 0, 0], Extrapolation.CLAMP),
    transform: [{ translateX: interpolate(motion.get(), [0, 1], [0, 8], Extrapolation.CLAMP) }],
  }));
  return (
    <View className="absolute inset-0" onLayout={onLayout} pointerEvents="box-none">
      {isOpen ? (
        <BackgroundPressExclusion className="absolute inset-0">
          <Pressable
            accessible={false}
            className="absolute inset-0"
            onPress={close}
            testID={`${idPrefix}-backdrop`}
          />
        </BackgroundPressExclusion>
      ) : null}
      <Animated.View
        accessibilityElementsHidden={isOpen}
        className="absolute left-4 flex-row-reverse items-center"
        importantForAccessibility={isOpen ? 'no-hide-descendants' : 'auto'}
        pointerEvents={isOpen ? 'none' : 'box-none'}
        style={[{ right: triggerRightInset, top, bottom }, position]}
      >
        <Animated.View style={triggerMotion}>
          <BackgroundPressExclusion>
            <Pressable
              accessibilityLabel={title}
              accessibilityRole="button"
              accessibilityState={{ expanded: false }}
              className="min-h-12 min-w-10 items-end justify-center py-3 pr-0.5 pl-5 active:opacity-60"
              hitSlop={8}
              onPress={open}
              testID={`${idPrefix}-trigger`}
            >
              <View className="w-3.5 items-end gap-1">
                {TRIGGER_TICKS.slice(0, tickCount).map((id, index) => (
                  <FisheyeTick
                    testID={`${idPrefix}-tick`}
                    count={tickCount}
                    key={id}
                    index={index}
                    scrollProgress={scrollProgress}
                  />
                ))}
              </View>
            </Pressable>
          </BackgroundPressExclusion>
        </Animated.View>
      </Animated.View>
      {!hasExited ? (
        <Animated.View
          accessibilityElementsHidden={!isOpen}
          className="absolute left-4 flex-row-reverse items-center"
          importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
          pointerEvents={isOpen ? 'box-none' : 'none'}
          style={[{ right: panelRightInset, top, bottom }, position]}
          testID={`${idPrefix}-layer`}
        >
          <Animated.View
            className="max-h-full max-w-full shrink"
            style={[{ transformOrigin: 'right center' }, panelMotion]}
          >
            {children}
          </Animated.View>
        </Animated.View>
      ) : null}
    </View>
  );
}

export const TurnDirectory = Object.assign(Frame, {
  List: DirectoryList,
  Panel: DirectoryPanel,
  maxTicks: MAX_TRIGGER_TICKS,
});
