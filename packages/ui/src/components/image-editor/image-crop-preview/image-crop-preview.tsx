import { Canvas, Group, Image as SkiaImage, useImage } from '@shopify/react-native-skia';
import { Image } from '@ui/components/image';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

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
  const { matrix, onError, onReadyChange, source } = props;
  const [skia, setSkia] = useState<{ uri: string; isReady: boolean } | null>(null);
  const identity = isIdentityMatrix(matrix);
  const skiaUri = skia?.uri ?? null;
  const nextSkiaUri = skiaUri === source.uri || !identity ? source.uri : null;
  if (skiaUri !== nextSkiaUri) {
    setSkia(nextSkiaUri === null ? null : { uri: nextSkiaUri, isReady: false });
  }
  const isSkiaReady = skia?.uri === source.uri && skia.isReady;
  const isPreviewReady = identity || isSkiaReady;
  useEffect(() => {
    onReadyChange?.(isPreviewReady);
  }, [isPreviewReady, onReadyChange]);
  const markSkiaReady = useCallback((uri: string) => {
    setSkia((current) => (current?.uri === uri ? { uri, isReady: true } : current));
  }, []);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Only show the unrotated fallback when the active frame also has an identity transform. */}
      {identity && !isSkiaReady ? (
        <Image
          accessible={false}
          contentFit="fill"
          onError={onError}
          source={{ uri: source.uri }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {skiaUri === source.uri ? (
        <SkiaImageCropPreview key={source.uri} {...props} onReady={markSkiaReady} />
      ) : null}
    </View>
  );
}
