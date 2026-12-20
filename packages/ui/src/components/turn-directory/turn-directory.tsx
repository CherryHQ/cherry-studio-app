import type { ReactNode } from 'react';
import { Platform, View, Pressable } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import { edgePanelInsets } from '../../layout/edge-panel';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { supportsLiquidGlass } from '../../materials/glass-capability';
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
function DirectoryPanelLayer({
  bottom,
  children,
  idPrefix,
  isOpen,
  motion,
  panelRightInset,
  position,
  top,
  usesNativeLiquidGlass,
}: {
  bottom: number;
  children: ReactNode;
  idPrefix: string;
  isOpen: boolean;
  motion: SharedValue<number>;
  panelRightInset: number;
  position: ReturnType<typeof useAnimatedStyle>;
  top: number;
  usesNativeLiquidGlass: boolean;
}) {
  // UIKit drops UIGlassEffect when an ancestor mounts with low opacity; keep GlassView opaque until motion advances, scaling any earlier close fade from that peak.
  const fadeSpan = useSharedValue(usesNativeLiquidGlass ? 0 : 0.25);
  useAnimatedReaction(
    () => (usesNativeLiquidGlass ? Math.min(0.25, Math.max(0, motion.get())) : 0.25),
    (nextSpan) => {
      if (nextSpan > fadeSpan.get()) {
        fadeSpan.set(nextSpan);
      }
    },
  );
  const panelMotion = useAnimatedStyle(() => {
    const progress = motion.get();
    const span = fadeSpan.get();
    const opacity = span > 0 ? Math.min(1, Math.max(0, progress / span)) : isOpen ? 1 : 0;
    return {
      opacity,
      transform: [
        { translateX: interpolate(progress, [0, 1], [24, 0]) },
        { scale: interpolate(progress, [0, 1], [0.86, 1]) },
      ],
    };
  });

  return (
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
  );
}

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
  const usesNativeLiquidGlass = Platform.OS === 'ios' && supportsLiquidGlass();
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
        <DirectoryPanelLayer
          bottom={bottom}
          idPrefix={idPrefix}
          isOpen={isOpen}
          motion={motion}
          panelRightInset={panelRightInset}
          position={position}
          top={top}
          usesNativeLiquidGlass={usesNativeLiquidGlass}
        >
          {children}
        </DirectoryPanelLayer>
      ) : null}
    </View>
  );
}

export const TurnDirectory = Object.assign(Frame, {
  List: DirectoryList,
  Panel: DirectoryPanel,
  maxTicks: MAX_TRIGGER_TICKS,
});
