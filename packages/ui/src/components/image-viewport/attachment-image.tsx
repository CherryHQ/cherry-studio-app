import { useState } from 'react';
import { View } from 'react-native';

import { Image } from '../image';
import { Typography } from '../typography';

type ImageFailureProps = { label: string; failureLabel: string };
export type AttachmentImageProps = ImageFailureProps & {
  initialAspectRatio?: number;
  /** Undefined keeps the frame while a thumbnail is loading. */
  uri?: string;
  unavailable?: boolean;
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
}: AttachmentImageProps) {
  const [aspectRatio, setAspectRatio] = useState(initialAspectRatio);
  const [failedUri, setFailedUri] = useState<string>();
  return (
    <View className="w-full overflow-hidden rounded-xl bg-secondary" style={{ aspectRatio }}>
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
              setAspectRatio(Math.max(source.width / source.height, 0.8));
          }}
        />
      )}
    </View>
  );
}
