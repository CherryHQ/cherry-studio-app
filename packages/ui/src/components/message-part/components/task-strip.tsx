import CheckIcon from '@cherrystudio/app-icons/icons/check';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { PropsWithChildren } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptics } from '../../../haptics';
import { pressMotion } from '../../../motion/tokens';
import { cn } from '../../../utils';
import { BackgroundPressExclusion } from '../../background-press';
import { ActivityDot } from '../../progress/activity-dot';
import { useTactilePress } from '../../tactile-pressable';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';
import type { TaskCardProps } from './task-card';

export type TaskPillProps = {
  title: string;
  status?: string;
  state: TaskCardProps['state'];
  accessibilityLabel: string;
  onPress: () => void;
  dismiss?: {
    accessibilityLabel: string;
    onPress: () => void;
    testID?: string;
  };
  testID?: string;
};

export function TaskStrip({
  accessibilityLabel,
  children,
  testID,
}: PropsWithChildren<{ accessibilityLabel: string; testID?: string }>) {
  return (
    <BackgroundPressExclusion>
      <ScrollView
        accessibilityLabel={accessibilityLabel}
        contentContainerClassName="flex-row items-center gap-2 px-1"
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        testID={testID}
      >
        {children}
      </ScrollView>
    </BackgroundPressExclusion>
  );
}

export function TaskPill({
  accessibilityLabel,
  dismiss,
  onPress,
  state,
  status,
  testID,
  title,
}: TaskPillProps) {
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    scaleTo: pressMotion.subtleScale,
  });
  const isAttention = state === 'attention';
  const isFailed = state === 'failed';
  const shellClass = isAttention
    ? 'border-warning-border bg-warning-subtle'
    : isFailed
      ? 'border-error-border bg-error-subtle'
      : 'border-border bg-popover';

  return (
    <Animated.View className="h-11 max-w-60 flex-row items-center" style={animatedStyle}>
      <View
        className={cn(
          'absolute inset-x-0 top-1.5 bottom-1.5 rounded-full border shadow-sm',
          shellClass,
        )}
        pointerEvents="none"
      />
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        className={cn(
          'h-full min-w-0 shrink flex-row items-center gap-1.5 rounded-full pl-2.5 active:opacity-75',
          dismiss ? 'pr-1.5' : 'pr-3',
        )}
        onPress={() => {
          haptics.light();
          onPress();
        }}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        testID={testID}
      >
        {state === 'running' ? (
          <ActivityDot active tone="primary" />
        ) : isAttention ? (
          <ActivityDot active tone="warning" />
        ) : state === 'completed' ? (
          <Glyph icon={CheckIcon} size="indicator" tone="success" fixed />
        ) : isFailed ? (
          <Glyph icon={TriangleAlertIcon} size="indicator" tone="error" fixed />
        ) : (
          <Glyph icon={MonitorIcon} size="indicator" tone="muted" fixed />
        )}
        <Typography.Caption
          emphasis="medium"
          fit="compress"
          numberOfLines={1}
          tone={isAttention ? 'warningContrast' : isFailed ? 'error' : 'default'}
        >
          {title}
        </Typography.Caption>
        {isAttention && status ? (
          <Typography.Caption
            emphasis="medium"
            fit="fixed"
            numberOfLines={1}
            tone="warningContrast"
          >
            {`· ${status}`}
          </Typography.Caption>
        ) : null}
      </Pressable>
      {dismiss ? (
        <Pressable
          accessibilityLabel={dismiss.accessibilityLabel}
          accessibilityRole="button"
          className="h-full min-w-9 items-center justify-center rounded-full pr-2.5 pl-1.5 active:opacity-60"
          onPress={() => {
            haptics.light();
            dismiss.onPress();
          }}
          testID={dismiss.testID}
        >
          <Glyph icon={XIcon} size="indicator" tone={isFailed ? 'error' : 'subtle'} fixed />
        </Pressable>
      ) : null}
    </Animated.View>
  );
}
