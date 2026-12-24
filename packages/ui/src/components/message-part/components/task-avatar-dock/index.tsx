import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptics } from '../../../../haptics';
import { useLiveReducedMotion } from '../../../../motion-preferences';
import { duration, easing, pressMotion, spring } from '../../../../motion/tokens';
import { cn } from '../../../../utils';
import { BackgroundPressExclusion } from '../../../background-press';
import { composerHorizontalScreenInset } from '../../../composer/utils/composer-dock-layout';
import { ActivityDot } from '../../../progress/activity-dot';
import { scrollToBottomButtonSize } from '../../../scroll-to-bottom-button';
import { SurfaceFrame } from '../../../surface/surface-frame/surface-frame';
import { useTactilePress } from '../../../tactile-pressable';
import { Glyph } from '../../../typography/glyph';

const BUTTON_SIZE = 40;
const BUTTON_GAP = 8;
const CENTER_CONTROL_CLEARANCE = 12;
const DOCK_AVATAR_SIZE = 32;
const DOCK_GAP_ABOVE_ACCESSORY = 12;
const ENTER_OFFSET_Y = 20;
const EXIT_DROP_Y = 56;

export type TaskAvatarDockItem = {
  id: string;
  accessibilityLabel: string;
  /** Stable key describing rendered avatar identity so unchanged renders skip state reconciliation. */
  avatarKey?: string;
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

type DockEntry = {
  item: TaskAvatarDockItem;
  exiting: boolean;
  exitToken: number;
};

type DockTransitionState = {
  entries: readonly DockEntry[];
  nextExitToken: number;
};

function isSameItem(left: TaskAvatarDockItem, right: TaskAvatarDockItem): boolean {
  return (
    left.id === right.id &&
    left.state === right.state &&
    left.accessibilityLabel === right.accessibilityLabel &&
    left.testID === right.testID &&
    left.avatarKey === right.avatarKey &&
    Boolean(left.renderAvatar) === Boolean(right.renderAvatar) &&
    left.onPress === right.onPress
  );
}

/**
 * Reconciles active items into one ordered entry list so exiting items keep their mounted
 * component instance and visual slot while animating downward, and identical active lists skip
 * redundant state updates.
 */
function reconcileEntries(
  current: DockTransitionState,
  items: readonly TaskAvatarDockItem[],
): DockTransitionState {
  const activeById = new Map(items.map((item) => [item.id, item]));
  const previousById = new Map(current.entries.map((entry) => [entry.item.id, entry]));
  const activeQueue = [...items];
  let nextExitToken = current.nextExitToken;
  const placedActiveIds = new Set<string>();
  const nextEntries: DockEntry[] = [];
  let changed = false;

  for (const entry of current.entries) {
    if (activeById.has(entry.item.id)) {
      const nextItem = activeQueue.shift();
      if (nextItem) {
        placedActiveIds.add(nextItem.id);
        const sameSlot = !entry.exiting && isSameItem(entry.item, nextItem);
        if (!sameSlot) changed = true;
        const ownExitToken = previousById.get(nextItem.id)?.exitToken ?? 0;
        nextEntries.push(
          sameSlot ? entry : { item: nextItem, exiting: false, exitToken: ownExitToken },
        );
      }
      continue;
    }

    if (entry.exiting) {
      nextEntries.push(entry);
    } else {
      nextExitToken += 1;
      changed = true;
      nextEntries.push({ item: entry.item, exiting: true, exitToken: nextExitToken });
    }
  }

  for (const item of activeQueue) {
    if (placedActiveIds.has(item.id)) continue;
    placedActiveIds.add(item.id);
    changed = true;
    nextEntries.push({ item, exiting: false, exitToken: 0 });
  }

  if (!changed && nextEntries.length === current.entries.length) {
    return current;
  }
  return { entries: nextEntries, nextExitToken };
}

function TaskAvatarSlot({
  entry,
  onExited,
}: {
  entry: DockEntry;
  onExited: (id: string, exitToken: number) => void;
}) {
  const { exiting, exitToken, item } = entry;
  const reducedMotion = useLiveReducedMotion();
  const {
    animatedStyle: pressStyle,
    handlePressIn,
    handlePressOut,
  } = useTactilePress({
    scaleTo: pressMotion.scale,
  });
  const translateY = useSharedValue(reducedMotion ? 0 : ENTER_OFFSET_Y);
  const scale = useSharedValue(reducedMotion ? 1 : 0.9);
  const opacity = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(translateY);
    cancelAnimation(scale);
    cancelAnimation(opacity);

    if (exiting) {
      const finish = (finished?: boolean) => {
        'worklet';
        if (finished) scheduleOnRN(onExited, item.id, exitToken);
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
          withTiming(0.76, {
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
  }, [exiting, exitToken, item.id, onExited, opacity, reducedMotion, scale, translateY]);

  const motionStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateY: translateY.get() }, { scale: scale.get() }],
  }));

  const isAttention = item.state === 'attention';
  const avatar = item.renderAvatar?.(DOCK_AVATAR_SIZE);

  return (
    <Animated.View pointerEvents={exiting ? 'none' : 'box-none'} style={motionStyle}>
      <BackgroundPressExclusion>
        <Pressable
          accessibilityLabel={item.accessibilityLabel}
          accessibilityRole="button"
          className="rounded-full active:opacity-80"
          disabled={exiting}
          hitSlop={4}
          onPress={() => {
            haptics.light();
            item.onPress();
          }}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          testID={item.testID}
        >
          <Animated.View className="rounded-full shadow-sm" style={pressStyle}>
            <SurfaceFrame
              className={cn('border bg-card', isAttention ? 'border-warning' : 'border-border')}
              cornerRadius={BUTTON_SIZE / 2}
              interactive
              style={styles.surface}
            >
              <View
                collapsable={false}
                className={cn(
                  'size-9 items-center justify-center rounded-full',
                  isAttention ? 'border-[1.5px] border-warning' : undefined,
                )}
              >
                {avatar ? (
                  <View className="size-8 items-center justify-center overflow-hidden rounded-full">
                    {avatar}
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
            </SurfaceFrame>
            <View className="absolute -right-0.5 -bottom-0.5 rounded-full border-2 border-card bg-card">
              <ActivityDot active={!exiting} tone={isAttention ? 'warning' : 'primary'} />
            </View>
          </Animated.View>
        </Pressable>
      </BackgroundPressExclusion>
    </Animated.View>
  );
}

/**
 * Floating circular buttons for currently active Agent tasks hosted inside `ComposerDock`'s
 * `floatingAccessory` slot (no horizontal bar background, sharing the composer's sticky transform).
 * Buttons stay left of the centered scroll-to-bottom control and wrap upward when needed; finished
 * buttons preserve their mounted instance while dropping downward behind the composer surface.
 */
export function TaskAvatarDock({ accessibilityLabel, items, testID }: TaskAvatarDockProps) {
  const { width: windowWidth } = useWindowDimensions();
  const [transition, setTransition] = useState<DockTransitionState>(() => ({
    entries: items.map((item) => ({ item, exiting: false, exitToken: 0 })),
    nextExitToken: 0,
  }));

  const reconciled = reconcileEntries(transition, items);
  if (reconciled !== transition) {
    setTransition(reconciled);
  }
  const { entries } = reconciled;

  const handleExited = useCallback((id: string, exitToken: number) => {
    setTransition((current) => {
      const nextEntries = current.entries.filter(
        (entry) => !(entry.item.id === id && entry.exiting && entry.exitToken === exitToken),
      );
      if (nextEntries.length === current.entries.length) return current;
      return { ...current, entries: nextEntries };
    });
  }, []);

  if (entries.length === 0) return null;

  // Keep row 1 clear of the centered ScrollToBottomButton (36pt) so 4+ tasks wrap upward instead.
  const leftLaneMaxWidth = Math.max(
    BUTTON_SIZE,
    Math.floor((windowWidth - scrollToBottomButtonSize) / 2) -
      composerHorizontalScreenInset -
      CENTER_CONTROL_CLEARANCE,
  );

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      pointerEvents="box-none"
      style={[styles.row, { maxWidth: leftLaneMaxWidth + composerHorizontalScreenInset }]}
      testID={testID}
    >
      {entries.map((entry) => (
        <TaskAvatarSlot key={entry.item.id} entry={entry} onExited={handleExited} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap-reverse',
    gap: BUTTON_GAP,
    paddingBottom: DOCK_GAP_ABOVE_ACCESSORY,
    paddingLeft: composerHorizontalScreenInset,
  },
  surface: {
    alignItems: 'center',
    height: BUTTON_SIZE,
    justifyContent: 'center',
    width: BUTTON_SIZE,
  },
});
