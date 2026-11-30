import { Canvas, Group, Image as SkiaImage, useImage } from '@shopify/react-native-skia';
import { StyleSheet } from 'react-native';

import type { ImageCropPreviewProps } from './image-crop-preview.types';

export function ImageCropPreview({ matrix, onError, scale, source }: ImageCropPreviewProps) {
  const image = useImage(source.uri, onError);

  return (
    <Canvas accessible={false} style={StyleSheet.absoluteFill}>
      <Group transform={[{ scale }]}>
        <Group matrix={matrix}>
          <SkiaImage
            image={image}
            x={0}
            y={0}
            width={source.width}
            height={source.height}
            fit="fill"
          />
        </Group>
      </Group>
    </Canvas>
  );
}
