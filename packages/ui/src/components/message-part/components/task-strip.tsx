import CheckIcon from '@cherrystudio/app-icons/icons/check';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { PropsWithChildren } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { haptics } from '../../../haptics';
import { cn } from '../../../utils';
import { BackgroundPressExclusion } from '../../background-press';
import { ActivityDot } from '../../progress/activity-dot';
import { TactilePressable } from '../../tactile-pressable';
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
        contentContainerClassName="flex-row items-center gap-2 px-1 py-0.5"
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
  const isAttention = state === 'attention';
  const isFailed = state === 'failed';
  const shellClass = isAttention
    ? 'border-warning-border bg-warning-subtle'
    : isFailed
      ? 'border-error-border bg-error-subtle'
      : 'border-border bg-popover';

  return (
    <View
      className={cn(
        'h-8 max-w-60 flex-row items-center overflow-hidden rounded-full border shadow-sm',
        shellClass,
      )}
    >
      <TactilePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        className="h-full min-w-0 shrink justify-center rounded-full"
        contentClassName={cn(
          'min-w-0 flex-row items-center gap-1.5 pl-2.5',
          dismiss ? 'pr-1.5' : 'pr-3',
        )}
        hitSlop={4}
        onPress={() => {
          haptics.light();
          onPress();
        }}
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
      </TactilePressable>
      {dismiss ? (
        <Pressable
          accessibilityLabel={dismiss.accessibilityLabel}
          accessibilityRole="button"
          className={cn(
            'h-full items-center justify-center rounded-full pr-2 pl-1',
            isAttention || isFailed ? 'active:opacity-75' : 'active:bg-secondary',
          )}
          hitSlop={6}
          onPress={() => {
            haptics.light();
            dismiss.onPress();
          }}
          testID={dismiss.testID}
        >
          <Glyph icon={XIcon} size="indicator" tone={isFailed ? 'error' : 'subtle'} fixed />
        </Pressable>
      ) : null}
    </View>
  );
}
