import { Canvas, Group, Image as SkiaImage, useImage } from '@shopify/react-native-skia';
import { StyleSheet, View } from 'react-native';

import { Image } from '../../image';
import type { ImageCropPreviewProps } from './image-crop-preview.types';

const IDENTITY_MATRIX = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

function isIdentityMatrix(matrix: readonly number[]) {
  return (
    matrix.length === IDENTITY_MATRIX.length &&
    IDENTITY_MATRIX.every((value, index) => matrix[index] === value)
  );
}

function SkiaImageCropPreview({ matrix, onError, scale, source }: ImageCropPreviewProps) {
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

export function ImageCropPreview(props: ImageCropPreviewProps) {
  if (isIdentityMatrix(props.matrix)) {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Image
          accessible={false}
          contentFit="fill"
          onError={props.onError}
          source={{ uri: props.source.uri }}
          style={StyleSheet.absoluteFill}
        />
      </View>
    );
  }

  return <SkiaImageCropPreview {...props} />;
}
