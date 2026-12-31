import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { BackgroundPressExclusion } from '@ui/components/background-press';
import type { MessagePartErrorProps } from '@ui/components/message-part/message-part.types';
import { Pressable, Text, View } from 'react-native';

const errorClassName = 'gap-1.5 rounded-lg border border-error-border bg-error-subtle p-3';

export function MessagePartError({
  accessibilityHint,
  message,
  onPress,
  title,
}: MessagePartErrorProps) {
  const content = (
    <>
      <View className="flex-row items-center gap-2">
        <TriangleAlertIcon className="shrink-0 text-error-subtle-foreground" size={15} />
        <Text
          className="min-w-0 flex-1 font-semibold text-base text-error-subtle-foreground"
          selectable
        >
          {title}
        </Text>
        {onPress ? (
          <ChevronRightIcon className="size-4 shrink-0 text-error-subtle-foreground" />
        ) : null}
      </View>
      <Text className="text-base text-error-subtle-foreground" selectable>
        {message}
      </Text>
    </>
  );

  if (onPress) {
    return (
      <BackgroundPressExclusion>
        <Pressable
          accessibilityHint={accessibilityHint}
          accessibilityLabel={`${title}, ${message}`}
          accessibilityRole="button"
          className={`${errorClassName} active:opacity-80`}
          onPress={onPress}
        >
          {content}
        </Pressable>
      </BackgroundPressExclusion>
    );
  }

  return <View className={errorClassName}>{content}</View>;
}
