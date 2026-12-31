import { BackgroundPressExclusion } from '@ui/components/background-press';
import type { MessagePartPlaceholderProps } from '@ui/components/message-part/message-part.types';
import { Pressable, Text, View } from 'react-native';

import { PendingDots } from '../message-part-pending';

export function MessagePartPlaceholder({
  description,
  label,
  onPress,
}: MessagePartPlaceholderProps) {
  const hasDescription = Boolean(description);
  const containerClassName = `flex-row gap-2 rounded-lg border border-border bg-secondary p-3 ${
    hasDescription ? '' : 'items-center'
  }`;
  const content = (
    <>
      <View className={hasDescription ? 'mt-0.5 size-5 justify-center' : 'size-5 justify-center'}>
        <PendingDots />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="font-semibold text-foreground text-base" selectable>
          {label}
        </Text>
        {description ? (
          <Text className="text-foreground text-base" selectable>
            {description}
          </Text>
        ) : null}
      </View>
    </>
  );

  if (onPress) {
    return (
      <BackgroundPressExclusion>
        <Pressable
          accessibilityLabel={label}
          accessibilityRole="link"
          className={`${containerClassName} active:opacity-70`}
          onPress={onPress}
        >
          {content}
        </Pressable>
      </BackgroundPressExclusion>
    );
  }

  return <View className={containerClassName}>{content}</View>;
}
