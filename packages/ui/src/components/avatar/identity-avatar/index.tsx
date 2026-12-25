import type { ReactNode } from 'react';

import type { AvatarImageProps } from '../avatar.types';
import { Avatar } from '../components/avatar';

export type IdentityAvatarProps = {
  accessibilityLabel: string;
  bare?: boolean;
  size?: number;
  testID?: string;
  source?: AvatarImageProps['source'];
  recyclingKey?: AvatarImageProps['recyclingKey'];
  cachePolicy?: AvatarImageProps['cachePolicy'];
  initial?: string;
  emoji?: string;
  fallbackContent?: ReactNode;
};

export function IdentityAvatar({
  accessibilityLabel,
  bare = false,
  source,
  emoji,
  fallbackContent,
  initial,
  size = 40,
  testID,
  recyclingKey,
  cachePolicy = 'memory-disk',
}: IdentityAvatarProps) {
  return (
    <Avatar accessibilityLabel={accessibilityLabel} bare={bare} size={size} testID={testID}>
      {source ? (
        <Avatar.Image
          accessibilityIgnoresInvertColors
          cachePolicy={cachePolicy}
          contentFit="cover"
          recyclingKey={recyclingKey}
          source={source}
        />
      ) : fallbackContent ? (
        <Avatar.Fallback>{fallbackContent}</Avatar.Fallback>
      ) : (
        <Avatar.Fallback
          textProps={{ style: { fontSize: Math.round(size * (emoji ? 0.58 : 0.42)) } }}
        >
          {emoji ?? initial ?? ''}
        </Avatar.Fallback>
      )}
    </Avatar>
  );
}
