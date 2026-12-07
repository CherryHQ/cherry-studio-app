import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Pressable, Text, View } from 'react-native';

import { BackgroundPressExclusion } from '../../background-press/background-press';
import type { MessagePartErrorProps } from '../message-part.types';

const errorClassName = 'gap-1.5 rounded-lg border border-error-border bg-error-subtle p-3';

export function MessagePartError({
  accessibilityHint,
  actions,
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

  const details = onPress ? (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={`${title}, ${message}`}
      accessibilityRole="button"
      className={`${actions ? 'gap-1.5' : errorClassName} active:opacity-80`}
      onPress={onPress}
    >
      {content}
    </Pressable>
  ) : (
    content
  );

  if (!actions && !onPress) return <View className={errorClassName}>{details}</View>;

  return (
    <BackgroundPressExclusion>
      {actions ? (
        <View className={errorClassName}>
          {details}
          <View className="mt-1 flex-row flex-wrap items-center gap-2">{actions}</View>
        </View>
      ) : (
        details
      )}
    </BackgroundPressExclusion>
  );
}
