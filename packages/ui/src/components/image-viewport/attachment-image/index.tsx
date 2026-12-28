import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useLayoutWidth } from '../../../layout/use-layout-width';
import { Image } from '../../image';
import { Typography } from '../../typography';
import type { ImageAnnotation } from '../annotated-image';
import { attachmentAspectRatio, fitImage } from '../image-coordinates';

const MARKER_SIZE = 24;

type ImageFailureProps = { label: string; failureLabel: string };
export type AttachmentImageProps = ImageFailureProps & {
  initialAspectRatio?: number;
  /** Undefined keeps the frame while a thumbnail is loading. */
  uri?: string;
  unavailable?: boolean;
  /** Optional read-only inspection. The standard image viewer owns zoom and pan. */
  inspection?: { annotations: readonly ImageAnnotation[]; onOpen: () => void };
};

export function ImageFailure({ label, failureLabel }: ImageFailureProps) {
  return (
    <View className="flex-1 items-center justify-center gap-2 p-4">
      <Typography.Body>{label}</Typography.Body>
      <Typography.Description>{failureLabel}</Typography.Description>
    </View>
  );
}

/** Mounted per attachment. A replacement preview can recover independently of a failed decode. */
export function AttachmentImage({
  initialAspectRatio = 1,
  uri,
  label,
  failureLabel,
  unavailable = false,
  inspection,
}: AttachmentImageProps) {
  const [loaded, setLoaded] = useState<{ uri?: string; ratio: number }>();
  const ratio = loaded?.uri === uri ? loaded?.ratio : undefined;
  const aspectRatio = ratio ?? initialAspectRatio;
  const { width, onLayout } = useLayoutWidth();
  const height = width / aspectRatio;
  const image = inspection && ratio && width ? fitImage(width, height, ratio) : undefined;
  const origin = (position: number, extent: number) =>
    Math.max(0, Math.min(extent - MARKER_SIZE, position - MARKER_SIZE / 2));
  const [failedUri, setFailedUri] = useState<string>();
  return (
    <View
      className="w-full overflow-hidden rounded-xl bg-secondary"
      style={{ aspectRatio }}
      onLayout={inspection ? onLayout : undefined}
    >
      {unavailable || (uri !== undefined && uri === failedUri) ? (
        <ImageFailure label={label} failureLabel={failureLabel} />
      ) : (
        <Image
          key={uri}
          source={uri}
          accessible={false}
          contentFit="contain"
          className="size-full"
          onError={() => setFailedUri(uri)}
          onLoad={({ source }) => {
            if (source.width > 0 && source.height > 0)
              setLoaded({ uri, ratio: attachmentAspectRatio(source.width, source.height) });
          }}
        />
      )}
      {inspection && image && uri && !unavailable && uri !== failedUri ? (
        <Pressable
          className="absolute inset-0 active:opacity-80"
          accessibilityRole="imagebutton"
          accessibilityLabel={label}
          onPress={inspection.onOpen}
        >
          {inspection.annotations.map(({ id, x, y }) => (
            <View
              key={id}
              pointerEvents="none"
              className="absolute items-center justify-center rounded-full border border-constant-white bg-primary"
              style={{
                width: MARKER_SIZE,
                height: MARKER_SIZE,
                left: origin(image.left + x * image.width, width),
                top: origin(image.top + y * image.height, height),
              }}
            >
              <Text
                maxFontSizeMultiplier={1.4}
                className="font-semibold text-primary-foreground text-xs"
              >
                {id}
              </Text>
            </View>
          ))}
        </Pressable>
      ) : null}
    </View>
  );
}
