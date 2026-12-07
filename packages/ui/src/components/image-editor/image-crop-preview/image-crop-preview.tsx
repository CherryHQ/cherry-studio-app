import { Canvas, Group, Image as SkiaImage, useImage } from '@shopify/react-native-skia';
import { useCallback, useEffect, useState } from 'react';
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

function SkiaImageCropPreview({
  matrix,
  onError,
  onReady,
  scale,
  source,
}: ImageCropPreviewProps & { onReady: (uri: string) => void }) {
  const image = useImage(source.uri, onError);
  const isReady = Boolean(image);
  useEffect(() => {
    if (isReady) onReady(source.uri);
  }, [isReady, onReady, source.uri]);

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
  const { matrix, onError, source } = props;
  const [skia, setSkia] = useState<{ uri: string; isReady: boolean } | null>(null);
  const skiaUri = skia?.uri ?? null;
  const nextSkiaUri = skiaUri === source.uri || !isIdentityMatrix(matrix) ? source.uri : null;
  if (skiaUri !== nextSkiaUri) {
    setSkia(nextSkiaUri === null ? null : { uri: nextSkiaUri, isReady: false });
  }
  const markSkiaReady = useCallback((uri: string) => {
    setSkia((current) => (current?.uri === uri ? { uri, isReady: true } : current));
  }, []);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Keep the decoded fallback mounted in place while the Skia layer loads. */}
      {skia?.uri === source.uri && skia.isReady ? null : (
        <Image
          accessible={false}
          contentFit="fill"
          onError={onError}
          source={{ uri: source.uri }}
          style={StyleSheet.absoluteFill}
        />
      )}
      {skiaUri === source.uri ? (
        <SkiaImageCropPreview key={source.uri} {...props} onReady={markSkiaReady} />
      ) : null}
    </View>
  );
}
