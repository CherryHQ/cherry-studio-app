import { type PropsWithChildren } from 'react';
import { Pressable, View, Text } from 'react-native';

import { Inline } from '../../../layout/content-stack';

export function SourceDivider({
  accessibilityLabel,
  onPress,
  children,
  testID,
}: PropsWithChildren<{ accessibilityLabel: string; onPress: () => void; testID?: string }>) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      className="flex-row items-center gap-3 px-4 py-3"
      onPress={onPress}
      testID={testID}
    >
      <View className="h-px flex-1 bg-border" />
      <Inline size="compress" testID={testID ? `${testID}-label` : undefined}>
        {children}
      </Inline>
      <View className="h-px flex-1 bg-border" />
    </Pressable>
  );
}

/** The title shrinks independently of its translated prefix and suffix. */
export function SourceTitle({ children, testID }: PropsWithChildren<{ testID?: string }>) {
  return (
    <Text
      className="min-w-0 max-w-56 shrink text-foreground text-sm underline"
      numberOfLines={1}
      testID={testID}
    >
      {children}
    </Text>
  );
}
