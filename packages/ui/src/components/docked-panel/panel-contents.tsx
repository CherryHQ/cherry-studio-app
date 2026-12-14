import CheckIcon from '@cherrystudio/app-icons/icons/check';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { BackgroundPressExclusion } from '../background-press';
import { ShimmerText } from '../shimmer-text';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

export function PanelContents({ children }: { children: ReactNode }) {
  return (
    <BackgroundPressExclusion className="shrink overflow-hidden rounded-3xl">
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
    <View className="px-2 py-2">
      <Text accessibilityRole="header" className="px-2 font-medium text-xs text-muted-foreground">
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
  state: 'running' | 'completed' | 'active' | 'inactive';
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={`${title}, ${status}`}
      accessibilityRole="button"
      className="min-h-11 flex-row items-center gap-2 rounded-xl px-2 active:bg-secondary"
      disabled={!onPress}
      onPress={onPress}
    >
      <Glyph icon={MonitorIcon} tone="muted" fixed />
      <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
        {title}
      </Typography.Compact>
      {state === 'running' ? (
        <ShimmerText className="max-w-[50%] font-medium text-xs" numberOfLines={1}>
          {status}
        </ShimmerText>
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
