import { Image } from '@ui/components/image';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { imageCropPreviewTransform } from './image-crop-preview-transform';
import type { ImageCropPreviewProps } from './image-crop-preview.types';

export function ImageCropPreview({
  matrix,
  onError,
  onReadyChange,
  scale,
  source,
}: ImageCropPreviewProps) {
  useEffect(() => {
    onReadyChange?.(true);
  }, [onReadyChange]);

  return (
    <View pointerEvents="none" style={styles.viewport}>
      <View
        style={{
          width: source.width * scale,
          height: source.height * scale,
          transformOrigin: 'top left',
          transform: [{ matrix: imageCropPreviewTransform(matrix, scale) }],
        }}
      >
        <Image
          accessible={false}
          contentFit="fill"
          onError={onError}
          source={{ uri: source.uri }}
          style={StyleSheet.absoluteFill}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});
