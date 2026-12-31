import { LegendList } from '@legendapp/list/react-native';
import { Typography } from '@ui/components/typography';
import { useState, type ReactNode } from 'react';
import { PixelRatio, View } from 'react-native';
import { withUniwind } from 'uniwind';

import { ZoomableImage } from '../zoomable-image';

export type ImagePage = { uri: string; width: number; height: number; label: string };
// Resolve padding and gaps before LegendList measures its virtual rows.
const ImagePageList = withUniwind(LegendList<ImagePage>);
const ORIGINAL_IMAGE_PIXELS = 6_000_000;

export function ImagePages({
  renderLongImage,
  images,
  onError,
  onZoomChange,
  width,
}: {
  images: readonly ImagePage[];
  renderLongImage: (page: ImagePage) => ReactNode;
  onError(): void;
  onZoomChange?(isZoomed: boolean): void;
  width: number;
}) {
  const [zoomedUri, setZoomedUri] = useState<string>();
  const first = images[0];
  const isLongImage = images.length === 1 && first.width * first.height > ORIGINAL_IMAGE_PIXELS;
  // A single long PNG stays inside the browser's viewport. Paged output can safely
  // retain its original pixels in bounded image views, including while scrolling.
  if (isLongImage) return renderLongImage(first);
  return (
    <ImagePageList
      data={images}
      estimatedItemSize={width}
      recycleItems={false}
      scrollEnabled={!zoomedUri}
      extraData={width}
      keyExtractor={(page) => page.uri}
      contentContainerClassName="items-center gap-4 py-4"
      renderItem={({ item }) => {
        const pageWidth = Math.min(width, item.width / PixelRatio.get());
        const pageHeight = (pageWidth * item.height) / item.width;
        return (
          <View className="self-center gap-2" style={{ width: pageWidth }}>
            {images.length > 1 ? (
              <Typography.Description align="center">{item.label}</Typography.Description>
            ) : null}
            <View className="overflow-hidden" style={{ width: pageWidth, height: pageHeight }}>
              <ZoomableImage
                accessibilityLabel={item.label}
                height={pageHeight}
                width={pageWidth}
                uri={item.uri}
                sourceResolution={
                  item.width * item.height <= ORIGINAL_IMAGE_PIXELS ? 'original' : 'display'
                }
                onError={onError}
                onZoomChange={(isZoomed) => {
                  setZoomedUri(isZoomed ? item.uri : undefined);
                  onZoomChange?.(isZoomed);
                }}
              />
            </View>
          </View>
        );
      }}
    />
  );
}
