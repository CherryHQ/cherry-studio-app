import { Spinner } from '@ui/components/loading/spinner';
import { ContentStack } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

export function DiagramPreview({
  action,
  accessibilityHint,
  accessibilityLabel,
  children,
  loadingLabel,
  onPress,
  title,
}: {
  action: ReactNode;
  accessibilityHint: string;
  accessibilityLabel: string;
  children: ReactNode;
  loadingLabel: string;
  onPress: () => void;
  title: string;
}) {
  return (
    <View className="h-48 overflow-hidden rounded-xl bg-code-block">
      <View className="h-9 flex-row items-center justify-between border-b border-foreground/20 pr-1 pl-3.5">
        <Text className="font-mono text-foreground/60 text-xs">{title}</Text>
        {action}
      </View>
      {children ? (
        <Pressable
          accessibilityHint={accessibilityHint}
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          className="flex-1"
          onPress={onPress}
        >
          <ContentStack size="fill" pointerEvents="none">
            {children}
          </ContentStack>
        </Pressable>
      ) : (
        <ContentStack align="center" justify="center" size="fill">
          <Spinner accessibilityLabel={loadingLabel} size="sm" />
        </ContentStack>
      )}
    </View>
  );
}
