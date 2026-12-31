import type { FileAttachmentPreviewProps } from '@ui/components/file-preview/file-preview.types';
import {
  fileDisplayStem,
  fileVisualPreset,
} from '@ui/components/file-preview/utils/file-presentation';
import { cn } from '@ui/utils/cn';
import { Text, View } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';

export function FileAttachmentPreview({
  categoryLabel,
  disabled = false,
  file,
  labels,
  onPress,
}: FileAttachmentPreviewProps) {
  const { icon: Icon, iconClassName } = fileVisualPreset(file);
  const handlePress = () => {
    if (!file || disabled) return;

    onPress();
  };

  return (
    <Pressable
      accessibilityLabel={file?.displayName ?? labels.unavailable}
      accessibilityRole="button"
      accessibilityState={!file || disabled ? { disabled: true } : undefined}
      className="active:opacity-70"
      disabled={!file || disabled}
      onPress={handlePress}
      style={{ width: '100%' }}
    >
      <View
        className="h-16 w-full flex-row overflow-hidden rounded-xl border border-border bg-secondary"
        style={{ borderCurve: 'continuous' }}
      >
        <View className="w-16 shrink-0 items-center justify-center overflow-hidden">
          <View
            className="size-10 items-center justify-center rounded-lg border border-border bg-background"
            style={{ borderCurve: 'continuous', transform: [{ rotate: '-5deg' }] }}
          >
            <Icon className={cn('size-5 shrink-0', iconClassName)} />
          </View>
        </View>
        <View className="min-w-0 flex-1 justify-center gap-0.5 pr-3">
          <Text className="text-base text-foreground" numberOfLines={1}>
            {file ? fileDisplayStem(file.displayName) : labels.unavailable}
          </Text>
          {file ? (
            <Text className="text-sm text-muted-foreground" numberOfLines={1}>
              {file.extensionLabel ? `${categoryLabel} · ${file.extensionLabel}` : categoryLabel}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}
