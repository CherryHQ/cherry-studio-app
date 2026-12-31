import type { MessagePartTranslationProps } from '@ui/components/message-part/message-part.types';
import { View } from 'react-native';

export function MessagePartTranslation({ children }: MessagePartTranslationProps) {
  return (
    <View className="gap-2">
      <View className="h-px bg-border" />
      {children}
    </View>
  );
}
