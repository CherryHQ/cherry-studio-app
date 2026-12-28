import { type ReactNode, useCallback } from 'react';
import { Platform, Pressable, type StyleProp, Text, View, type ViewStyle } from 'react-native';
import Animated, {
  type EntryExitAnimationFunction,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { haptics } from '../../../haptics';
import { duration, easing, fadeFastEnter, fadeExit, rowLayoutTransition } from '../../../motion';
import { Surface } from '../../surface';
import { TactilePressable } from '../../tactile-pressable';
import type { DockFeedback, DockIcon, DockTabs } from '../types';
import { withDockTiming } from '../use-dock-visibility';

// Motion: drop preview enters from subtle scale (0.94 -> 1) + fade rather than scale(0).
const navPreviewEnter: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.94 }] },
    animations: {
      opacity: withDockTiming(1),
      transform: [{ scale: withDockTiming(1) }],
    },
  };
};

const HORIZONTAL_PRESS_IN_TIMING = {
  duration: duration.washIn,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;
const HORIZONTAL_PRESS_OUT_TIMING = {
  duration: duration.washOut,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;
const ACTIVE_PILL_VISIBLE_STYLE: ViewStyle = { opacity: 1 };
const ACTIVE_PILL_HIDDEN_STYLE: ViewStyle = { opacity: 0 };
const SELECTION_FILL = 'bg-secondary dark:bg-secondary-active';

const COLLAPSED_DETACHED_STYLE: ViewStyle = {
  height: 1,
  left: 0,
  opacity: 0,
  overflow: 'hidden',
  position: 'absolute',
  top: 0,
  width: 1,
};

type NavDragStatusPillProps = {
  containerClassName?: string;
  pillTestID: string;
  status?: DockFeedback['status'];
  style: StyleProp<ViewStyle>;
};

export function NavDragStatusPill({
  containerClassName,
  pillTestID,
  status,
  style,
}: NavDragStatusPillProps) {
  if (!status) return null;
  return (
    <Animated.View
      className={containerClassName}
      entering={fadeFastEnter}
      exiting={fadeExit}
      pointerEvents="none"
      style={style}
    >
      <Surface shape="pill">
        <View
          className={`px-3.5 py-1.5 ${status.muted ? 'bg-secondary/40' : ''}`}
          testID={pillTestID}
        >
          <Text
            className={
              status.muted
                ? 'text-muted-foreground text-xs font-medium'
                : 'text-foreground text-xs font-medium'
            }
          >
            {status.label}
          </Text>
        </View>
      </Surface>
    </Animated.View>
  );
}

type NavTabCapsuleProps = {
  color: string;
  filled: boolean;
  renderIcon: DockIcon;
  isActive: boolean;
  isDragPreview?: boolean;
};

function NavTabCapsule({
  color,
  filled,
  renderIcon,
  isActive,
  isDragPreview = false,
}: NavTabCapsuleProps) {
  const capsuleClassName = 'h-11 w-11 items-center justify-center rounded-full';
  const stateClassName = isDragPreview
    ? 'bg-secondary-active border-border-selected border border-dashed'
    : isActive
      ? 'bg-secondary-active'
      : '';

  return (
    <View
      className={stateClassName ? `${capsuleClassName} ${stateClassName}` : capsuleClassName}
      collapsable={false}
    >
      {renderIcon({ color, filled, size: 22 })}
    </View>
  );
}

type ButtonProps = {
  accessibilityLabel: string;
  foregroundColor: string;
  isActive: boolean;
  isDragPreview: boolean;
  isDraggingOut: boolean;
  mutedForegroundColor: string;
  onPress: () => void;
  wrap?: (button: ReactNode) => ReactNode;
  renderIcon: DockIcon;
  rippleColor?: string;
  tabId: string;
  testIDPrefix: 'floating-nav' | 'vertical-rail';
};

function NavHorizontalTabButton({
  accessibilityLabel,
  foregroundColor,
  renderIcon,
  isActive,
  isDragPreview,
  isDraggingOut,
  mutedForegroundColor,
  onPress,
  wrap,
  rippleColor,
  tabId,
  testIDPrefix,
}: ButtonProps) {
  const isAndroid = Platform?.OS === 'android';
  const isVisualActive = isActive || isDragPreview;
  const pressWashOpacity = useSharedValue(0);

  const handlePressIn = useCallback(() => {
    if (!isAndroid) {
      pressWashOpacity.set(withTiming(1, HORIZONTAL_PRESS_IN_TIMING));
    }
  }, [isAndroid, pressWashOpacity]);

  const handlePressOut = useCallback(() => {
    if (!isAndroid) {
      pressWashOpacity.set(withTiming(0, HORIZONTAL_PRESS_OUT_TIMING));
    }
  }, [isAndroid, pressWashOpacity]);

  const pressWashStyle = useAnimatedStyle(() => ({
    opacity: pressWashOpacity.get() * 0.75,
  }));

  const button = (
    <View className="h-11.5 w-full overflow-hidden rounded-full" collapsable={false}>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="tab"
        accessibilityState={{ selected: isActive }}
        android_ripple={
          isAndroid && rippleColor
            ? { borderless: false, color: rippleColor, foreground: true }
            : undefined
        }
        className={`h-full w-full items-center justify-center rounded-full ${
          isDraggingOut ? 'opacity-35' : ''
        }`}
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        testID={`${testIDPrefix}-tab-${tabId}`}
      >
        {/* Preserve the local layer's rounded clipping across Android state changes (#1899). */}
        <View
          className={`${SELECTION_FILL} absolute inset-0 rounded-full`}
          collapsable={false}
          pointerEvents="none"
          style={isVisualActive ? ACTIVE_PILL_VISIBLE_STYLE : ACTIVE_PILL_HIDDEN_STYLE}
          testID={`${testIDPrefix}-active-pill-${tabId}`}
        />
        {!isAndroid ? (
          <Animated.View
            className={`${SELECTION_FILL} absolute inset-0 rounded-full`}
            pointerEvents="none"
            style={pressWashStyle}
            testID={`${testIDPrefix}-press-wash-${tabId}`}
          />
        ) : null}
        {isDragPreview ? (
          <View
            className="border-border-selected absolute inset-0 rounded-full border border-dashed"
            pointerEvents="none"
            testID={`${testIDPrefix}-dashed-border-${tabId}`}
          />
        ) : null}
        {renderIcon({
          color: isVisualActive ? foregroundColor : mutedForegroundColor,
          filled: isVisualActive,
          size: 24,
          strokeWidth: 2,
        })}
      </Pressable>
    </View>
  );
  return wrap ? wrap(button) : button;
}

function NavVerticalTabButton({
  accessibilityLabel,
  foregroundColor,
  renderIcon,
  isActive,
  isDragPreview,
  isDraggingOut,
  mutedForegroundColor,
  onPress,
  wrap,
  tabId,
  testIDPrefix,
}: ButtonProps) {
  const button = (
    <TactilePressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tab"
      accessibilityState={{ selected: isActive }}
      className={`h-11 w-11 items-center justify-center rounded-full active:bg-secondary/60 ${
        isDraggingOut ? 'opacity-35' : ''
      }`}
      onPress={onPress}
      testID={`${testIDPrefix}-tab-${tabId}`}
    >
      <NavTabCapsule
        color={isActive || isDragPreview ? foregroundColor : mutedForegroundColor}
        filled={isActive || isDragPreview}
        renderIcon={renderIcon}
        isActive={isActive}
        isDragPreview={isDragPreview}
      />
    </TactilePressable>
  );
  return wrap ? wrap(button) : button;
}

type NavTabStripProps<Id extends string> = DockTabs<Id> & {
  foregroundColor: string;
  mutedForegroundColor: string;
  orientation: 'horizontal' | 'vertical';
  rippleColor?: string;
};

export function NavTabStrip<Id extends string>({
  value,
  items,
  onValueChange,
  drag,
  wrapItem,
  foregroundColor,
  mutedForegroundColor,
  orientation,
  rippleColor,
}: NavTabStripProps<Id>) {
  const isHorizontal = orientation === 'horizontal';
  const testIDPrefix = isHorizontal ? 'floating-nav' : 'vertical-rail';
  const itemWrapperClassName = isHorizontal
    ? 'flex-1 max-w-25 items-center justify-center'
    : undefined;
  const Button = isHorizontal ? NavHorizontalTabButton : NavVerticalTabButton;

  return (
    <>
      {items.map(({ accessibilityLabel, value: tabId, state, renderIcon }) => {
        if (state === 'insert') {
          return (
            <Animated.View
              key={tabId}
              className={itemWrapperClassName}
              entering={navPreviewEnter}
              layout={rowLayoutTransition}
              testID={`${testIDPrefix}-preview-${tabId}`}
            >
              {isHorizontal ? (
                <View
                  className={`${SELECTION_FILL} h-11.5 w-full items-center justify-center overflow-hidden rounded-full`}
                  collapsable={false}
                >
                  <View
                    className="border-border-selected absolute inset-0 rounded-full border border-dashed"
                    pointerEvents="none"
                    testID={`${testIDPrefix}-dashed-border-${tabId}`}
                  />
                  {renderIcon({ color: foregroundColor, filled: true, size: 24, strokeWidth: 2 })}
                </View>
              ) : (
                <View className="h-11 w-11 items-center justify-center">
                  <NavTabCapsule
                    color={foregroundColor}
                    filled
                    renderIcon={renderIcon}
                    isActive
                    isDragPreview
                  />
                </View>
              )}
            </Animated.View>
          );
        }

        const detached = state === 'detached';
        const isActive = !detached && tabId === value;
        const button = (
          <Button
            accessibilityLabel={accessibilityLabel}
            foregroundColor={foregroundColor}
            isActive={isActive}
            isDragPreview={state === 'move'}
            isDraggingOut={detached}
            mutedForegroundColor={mutedForegroundColor}
            wrap={wrapItem ? (target) => wrapItem(tabId, target) : undefined}
            onPress={() => {
              if (detached) return;
              if (!isActive) haptics.selection();
              onValueChange(tabId);
            }}
            renderIcon={renderIcon}
            rippleColor={rippleColor}
            tabId={tabId}
            testIDPrefix={testIDPrefix}
          />
        );
        return (
          <Animated.View
            key={tabId}
            className={detached ? undefined : itemWrapperClassName}
            layout={drag && !detached ? rowLayoutTransition : undefined}
            style={detached ? COLLAPSED_DETACHED_STYLE : undefined}
            testID={detached ? `${testIDPrefix}-detached-${tabId}` : undefined}
          >
            {button}
          </Animated.View>
        );
      })}
    </>
  );
}
