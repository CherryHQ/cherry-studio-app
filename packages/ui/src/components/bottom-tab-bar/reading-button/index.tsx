import { type ReactNode } from 'react';
import { I18nManager, StyleSheet, type ViewProps } from 'react-native';
import Animated, {
  type DerivedValue,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { readingButtonSize, readingLens } from '../../../layout/reading-dock';
import { composerHorizontalScreenInset } from '../../composer/utils/composer-dock-layout';
import { Surface } from '../../surface';
import { TactilePressable } from '../../tactile-pressable';
import { BOTTOM_TAB_BAR_PILL_HEIGHT } from '../bottom-tab-bar.types';

type ReadingButtonProps = {
  children: ReactNode;
  expandLabel: string;
  minimized: DerivedValue<boolean>;
  pillWidth: number;
  progress: SharedValue<number>;
  requested: SharedValue<boolean>;
  slotCenter: number;
  testID?: string;
};

/** The highlighted destination lifts out of the strip. Its icon travels with it instead
 * of refracting a second destination from the fixed horizontal scrub snapshot. */
export function ReadingButton({
  children,
  expandLabel,
  minimized,
  pillWidth,
  progress,
  requested,
  slotCenter,
  testID,
}: ReadingButtonProps) {
  const insets = useSafeAreaInsets();
  const rtl = I18nManager.isRTL;
  const direction = rtl ? -1 : 1;
  const start = (rtl ? insets.right : insets.left) + composerHorizontalScreenInset;
  const travel = direction * (slotCenter - start - readingButtonSize / 2);
  const buttonProps = useAnimatedProps<ViewProps>(() => ({
    accessibilityElementsHidden: !minimized.get(),
    importantForAccessibility: minimized.get() ? 'auto' : 'no-hide-descendants',
    pointerEvents: minimized.get() ? 'box-none' : 'none',
  }));
  const lens = useDerivedValue(() =>
    readingLens(progress.get(), pillWidth, BOTTOM_TAB_BAR_PILL_HEIGHT),
  );
  const position = useAnimatedStyle(() => ({
    opacity: minimized.get() ? 1 : 0,
    transform: [
      { translateX: travel * (1 - lens.get().travel) + direction * lens.get().drift },
      { translateY: lens.get().lift },
    ],
  }));
  const glass = useAnimatedStyle(() => ({
    transform: [
      { rotate: `${direction * lens.get().tilt}rad` },
      { scaleX: lens.get().scaleX },
      { scaleY: lens.get().scaleY },
    ],
  }));
  const icon = useAnimatedStyle(() => ({
    transform: [{ scale: lens.get().magnification }],
  }));
  const tint = useAnimatedStyle(() => ({ opacity: lens.get().restingOpacity }));

  return (
    <Animated.View
      animatedProps={buttonProps}
      className="absolute top-0"
      collapsable={false}
      style={[{ start }, position]}
    >
      <TactilePressable
        accessibilityLabel={expandLabel}
        accessibilityRole="button"
        accessibilityState={{ expanded: false }}
        className="rounded-full"
        contentClassName="size-12 items-center justify-center"
        onPress={() => requested.set(false)}
        scaleTo={1.08}
        testID={testID}
      >
        <Animated.View
          className="absolute inset-0 rounded-full shadow-sm shadow-constant-black/10 dark:shadow-constant-black/35"
          pointerEvents="none"
          style={glass}
        >
          <Surface
            backdropSampling="active"
            interactive
            shape="circle"
            style={StyleSheet.absoluteFill}
            tone="chrome"
          />
          <Animated.View
            className="absolute inset-0 rounded-full bg-secondary-active/75 dark:bg-secondary-active"
            style={tint}
          />
        </Animated.View>
        <Animated.View pointerEvents="none" style={icon}>
          {children}
        </Animated.View>
      </TactilePressable>
    </Animated.View>
  );
}
