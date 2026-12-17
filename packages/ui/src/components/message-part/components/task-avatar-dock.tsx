import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptics } from '../../../haptics';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { duration, easing, pressMotion, spring } from '../../../motion/tokens';
import { cn } from '../../../utils';
import { BackgroundPressExclusion } from '../../background-press';
import { ActivityDot } from '../../progress/activity-dot';
import { useTactilePress } from '../../tactile-pressable';
import { Glyph } from '../../typography/glyph';

const ENTER_OFFSET_Y = 20;
const EXIT_DROP_Y = 48;
const DOCK_AVATAR_SIZE = 32;

export type TaskAvatarDockItem = {
  id: string;
  accessibilityLabel: string;
  renderAvatar?: (size: number) => ReactNode;
  state: 'running' | 'attention';
  onPress: () => void;
  testID?: string;
};

export type TaskAvatarDockProps = {
  accessibilityLabel: string;
  items: readonly TaskAvatarDockItem[];
  testID?: string;
};

function TaskAvatarSlot({
  exiting,
  item,
  onExited,
}: {
  exiting: boolean;
  item: TaskAvatarDockItem;
  onExited: (id: string) => void;
}) {
  const reducedMotion = useLiveReducedMotion();
  const {
    animatedStyle: pressStyle,
    handlePressIn,
    handlePressOut,
  } = useTactilePress({
    scaleTo: pressMotion.scale,
  });
  const translateY = useSharedValue(reducedMotion ? 0 : ENTER_OFFSET_Y);
  const scale = useSharedValue(reducedMotion ? 1 : 0.92);
  const opacity = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(translateY);
    cancelAnimation(scale);
    cancelAnimation(opacity);

    if (exiting) {
      const finish = (finished?: boolean) => {
        'worklet';
        if (finished) scheduleOnRN(onExited, item.id);
      };
      if (reducedMotion) {
        opacity.set(
          withTiming(0, { duration: duration.instant, reduceMotion: ReduceMotion.Never }, finish),
        );
      } else {
        translateY.set(
          withSpring(
            EXIT_DROP_Y,
            { ...spring.settle, overshootClamping: true, reduceMotion: ReduceMotion.Never },
            finish,
          ),
        );
        scale.set(
          withTiming(0.86, {
            duration: duration.fast,
            easing: easing.settle,
            reduceMotion: ReduceMotion.Never,
          }),
        );
        opacity.set(
          withTiming(0, {
            duration: duration.fast,
            easing: easing.settle,
            reduceMotion: ReduceMotion.Never,
          }),
        );
      }
      return;
    }

    if (reducedMotion) {
      translateY.set(0);
      scale.set(1);
      opacity.set(withTiming(1, { duration: duration.instant, reduceMotion: ReduceMotion.Never }));
    } else {
      translateY.set(withSpring(0, { ...spring.morph, reduceMotion: ReduceMotion.Never }));
      scale.set(withSpring(1, { ...spring.morph, reduceMotion: ReduceMotion.Never }));
      opacity.set(
        withTiming(1, {
          duration: duration.fast,
          easing: easing.settle,
          reduceMotion: ReduceMotion.Never,
        }),
      );
    }
  }, [exiting, item.id, onExited, opacity, reducedMotion, scale, translateY]);

  const motionStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateY: translateY.get() }, { scale: scale.get() }],
  }));

  const isAttention = item.state === 'attention';

  return (
    <Animated.View pointerEvents={exiting ? 'none' : 'auto'} style={motionStyle}>
      <Animated.View style={pressStyle}>
        <Pressable
          accessibilityLabel={item.accessibilityLabel}
          accessibilityRole="button"
          className="size-11 items-center justify-center rounded-full active:opacity-80"
          disabled={exiting}
          onPress={() => {
            haptics.light();
            item.onPress();
          }}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          testID={item.testID}
        >
          <View
            className={cn(
              'size-9 items-center justify-center rounded-full border bg-popover shadow-sm',
              isAttention ? 'border-warning' : 'border-border',
            )}
          >
            {item.renderAvatar ? (
              <View className="size-8 items-center justify-center overflow-hidden rounded-full">
                {item.renderAvatar(DOCK_AVATAR_SIZE)}
              </View>
            ) : (
              <Glyph
                icon={MonitorIcon}
                size="inline"
                tone={isAttention ? 'warning' : 'muted'}
                fixed
              />
            )}
          </View>
          <View className="absolute right-1 bottom-1 rounded-full border-2 border-background bg-background">
            <ActivityDot active={!exiting} tone={isAttention ? 'warning' : 'primary'} />
          </View>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * Compact horizontal dock of active Agent avatars above the composer. Only in-progress tasks are
 * shown; finished items drop smoothly downward behind the composer edge and unmount.
 */
export function TaskAvatarDock({ accessibilityLabel, items, testID }: TaskAvatarDockProps) {
  const [transition, setTransition] = useState<{
    prevItems: readonly TaskAvatarDockItem[];
    exiting: readonly TaskAvatarDockItem[];
  }>(() => ({ prevItems: items, exiting: [] }));

  let exiting = transition.exiting;
  if (transition.prevItems !== items) {
    const activeIds = new Set(items.map((item) => item.id));
    const nextExiting = transition.exiting.filter((item) => !activeIds.has(item.id));
    const exitingIds = new Set(nextExiting.map((item) => item.id));
    for (const prev of transition.prevItems) {
      if (!activeIds.has(prev.id) && !exitingIds.has(prev.id)) {
        nextExiting.push(prev);
        exitingIds.add(prev.id);
      }
    }
    exiting = nextExiting;
    setTransition({ prevItems: items, exiting: nextExiting });
  }

  const handleExited = useCallback((id: string) => {
    setTransition((current) => {
      if (!current.exiting.some((item) => item.id === id)) return current;
      return {
        ...current,
        exiting: current.exiting.filter((item) => item.id !== id),
      };
    });
  }, []);

  if (items.length === 0 && exiting.length === 0) return null;

  return (
    <BackgroundPressExclusion className="h-11 max-w-full self-start overflow-hidden">
      <ScrollView
        accessibilityLabel={accessibilityLabel}
        className="h-11 grow-0"
        contentContainerClassName="h-11 flex-row items-center gap-1"
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        testID={testID}
      >
        {items.map((item) => (
          <TaskAvatarSlot key={item.id} exiting={false} item={item} onExited={handleExited} />
        ))}
        {exiting.map((item) => (
          <TaskAvatarSlot key={item.id} exiting item={item} onExited={handleExited} />
        ))}
      </ScrollView>
    </BackgroundPressExclusion>
  );
}
