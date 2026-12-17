import CheckIcon from '@cherrystudio/app-icons/icons/check';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { cn } from '../../utils';
import { pressSurface } from '../../utils/press-surface';
import { BackgroundPressExclusion } from '../background-press';
import { ActivityDot } from '../progress/activity-dot';
import { ShimmerText } from '../shimmer-text';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

export function PanelContents({ children }: { children: ReactNode }) {
  return (
    <BackgroundPressExclusion
      className={cn('shrink overflow-hidden', pressSurface.panel.outerRadiusClassName)}
    >
      <ScrollView
        className="shrink"
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    </BackgroundPressExclusion>
  );
}

export function PanelSection({
  children,
  title,
  kind,
  divided = false,
}: {
  children: ReactNode;
  title: string;
  kind: 'tasks' | 'files';
  divided?: boolean;
}) {
  return kind === 'tasks' ? (
    <View className={pressSurface.panel.containerPaddingClassName}>
      <Text accessibilityRole="header" className="px-2.5 font-medium text-xs text-muted-foreground">
        {title}
      </Text>
      {children}
    </View>
  ) : (
    <View className={divided ? 'border-border-subtle border-t px-4 py-2' : 'px-4 py-2'}>
      <Typography.Caption accessibilityRole="header" emphasis="medium">
        {title}
      </Typography.Caption>
      {children}
    </View>
  );
}

export function PanelTask({
  title,
  status,
  state,
  onPress,
}: {
  title: string;
  status: string;
  state: 'running' | 'attention' | 'completed' | 'active' | 'inactive';
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={`${title}, ${status}`}
      accessibilityRole="button"
      className={cn(
        'min-h-11 flex-row items-center gap-2 px-2.5 active:bg-secondary',
        pressSurface.panel.itemRadiusClassName,
      )}
      disabled={!onPress}
      onPress={onPress}
    >
      <Glyph icon={MonitorIcon} tone={state === 'attention' ? 'warning' : 'muted'} fixed />
      <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
        {title}
      </Typography.Compact>
      {state === 'running' ? (
        <ShimmerText className="max-w-[50%] font-medium text-xs" numberOfLines={1}>
          {status}
        </ShimmerText>
      ) : state === 'attention' ? (
        <View className="max-w-[50%] flex-row items-center gap-1.5 rounded-full border border-warning-border bg-warning-subtle px-2 py-0.5">
          <ActivityDot active tone="warning" />
          <Typography.Caption emphasis="medium" numberOfLines={1} tone="warningContrast">
            {status}
          </Typography.Caption>
        </View>
      ) : state === 'completed' ? (
        <Glyph icon={CheckIcon} size="caption" tone="muted" />
      ) : (
        <Text
          className={
            state === 'active'
              ? 'max-w-[50%] font-medium text-xs text-foreground'
              : 'max-w-[50%] text-xs text-foreground-tertiary'
          }
          numberOfLines={1}
        >
          {status}
        </Text>
      )}
    </Pressable>
  );
}
