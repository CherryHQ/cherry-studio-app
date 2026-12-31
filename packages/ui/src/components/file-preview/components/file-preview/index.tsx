import type { FilePreviewProps } from '@ui/components/file-preview/file-preview.types';
import { useFilePreviewPlugins } from '@ui/components/file-preview/hooks/use-file-preview-plugins';
import { resolvePreviewSize } from '@ui/components/file-preview/preview-size';
import { createElement } from 'react';
import { View } from 'react-native';

import { FilePreviewUnavailable } from '../fallback-preview';
import { FileCardPreview } from '../file-card-preview';
import { FilePreviewFrame } from '../file-preview-frame';

export function FilePreview({
  badge,
  disabled,
  metadata,
  transfer,
  file,
  labels,
  onError,
  onPress,
  size,
  iconSize,
  variant = 'thumbnail',
}: FilePreviewProps) {
  const resolvedSize = resolvePreviewSize(size);
  const { resolve } = useFilePreviewPlugins();
  const handlePress = onPress
    ? () => {
        if (disabled || (!file && !metadata)) {
          return;
        }
        onPress();
      }
    : undefined;
  const Preview = file ? resolve(file.kind) : undefined;

  return (
    <FilePreviewFrame
      accessibilityLabel={file?.displayName ?? metadata?.displayName ?? labels.unavailable}
      disabled={disabled || (!file && !metadata)}
      transfer={transfer}
      onPress={handlePress}
      size={resolvedSize}
      variant={variant}
    >
      {!file && metadata ? (
        <FileCardPreview
          badge={badge}
          file={metadata}
          iconSize={iconSize}
          variant={variant === 'thumbnail' ? 'attachment' : variant}
        />
      ) : file && Preview ? (
        variant !== 'thumbnail' && file.kind !== 'image' ? (
          <FileCardPreview badge={badge} file={file} iconSize={iconSize} variant={variant} />
        ) : (
          <>
            {createElement(Preview, { file, onError, size: resolvedSize })}
            {badge ? (
              <View className="absolute right-3 bottom-3 max-w-3/4" pointerEvents="none">
                {badge}
              </View>
            ) : null}
          </>
        )
      ) : (
        <FilePreviewUnavailable label={labels.unavailable} size={resolvedSize} />
      )}
    </FilePreviewFrame>
  );
}
