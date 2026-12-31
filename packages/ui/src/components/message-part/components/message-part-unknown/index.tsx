import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import type { MessagePartUnknownProps } from '@ui/components/message-part/message-part.types';
import { Text, View } from 'react-native';

export function MessagePartUnknown({ label, testID }: MessagePartUnknownProps) {
  return (
    <View
      accessibilityLabel={label}
      className="flex-row items-center gap-2 rounded-lg border border-warning-border bg-warning-subtle p-3"
      testID={testID}
    >
      <TriangleAlertIcon className="size-4 shrink-0 text-warning-subtle-foreground" />
      <Text className="text-base text-warning-subtle-foreground">{label}</Text>
    </View>
  );
}
