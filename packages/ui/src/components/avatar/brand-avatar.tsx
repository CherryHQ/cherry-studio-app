import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

import type { BrandIconSource } from '../../icons/types';
import { Image, type ImageProps } from '../image';
import { Typography } from '../typography';
import { getBrandAvatarFallback } from './brand-fallback';
import { Avatar } from './components/avatar';
import { useAvatarContext } from './hooks/use-avatar-context';

const BRAND_AVATAR_SIZE = 26;
const BRAND_AVATAR_INITIAL_FONT_SIZE = 14;

export type BrandAvatarProps = {
  /**
   * What to show inside the frame — usually {@link BrandAvatarIcon} or
   * {@link BrandAvatarPhoto}. Omit it to fall back to `label`'s first character
   * over its generated background color.
   */
  children?: ReactNode;
  label: string;
  /**
   * Lists use a rounded brand tile. Editing forms can choose a circle.
   */
  shape?: 'circle' | 'rounded';
  size?: number;
  testID?: string;
};

/**
 * Hairline-framed brand logo, shared by provider settings and the usage
 * ranking. Sizing lives here so the content components can scale against it.
 */
function BrandFrame({
  children,
  label,
  shape = 'rounded',
  size = BRAND_AVATAR_SIZE,
  testID,
}: BrandAvatarProps) {
  const { borderRadius } = useResolveClassNames('rounded-md');
  const fallback = children === undefined ? getBrandAvatarFallback(label) : undefined;
  const frameRadius =
    shape === 'circle' ? size / 2 : typeof borderRadius === 'number' ? borderRadius : 0;

  return (
    <Avatar
      accessibilityLabel={label}
      radius={frameRadius}
      shape={shape}
      size={size}
      testID={testID}
    >
      {fallback ? (
        <Avatar.Fallback
          style={{ backgroundColor: fallback.backgroundColor }}
          textProps={{
            className: fallback.textClass,
            style: {
              fontSize: (size * BRAND_AVATAR_INITIAL_FONT_SIZE) / BRAND_AVATAR_SIZE,
            },
          }}
        >
          {fallback.initial}
        </Avatar.Fallback>
      ) : (
        children
      )}
    </Avatar>
  );
}

type BrandAvatarIconProps = { source: BrandIconSource; recyclingKey?: string };

function BrandAvatarIcon({ recyclingKey, source }: BrandAvatarIconProps) {
  const { shape } = useAvatarContext('BrandAvatar.Icon');
  const { theme } = useUniwind();
  return (
    <Avatar.Image
      cachePolicy="memory-disk"
      contentFit="contain"
      recyclingKey={recyclingKey}
      scale={source.fit?.[shape] ?? 1}
      source={source[theme === 'dark' ? 'dark' : 'light']}
    />
  );
}

/** User-supplied avatar, cropped to fill the whole frame. */
function BrandAvatarPhoto({ uri }: { uri: string }) {
  return (
    <Avatar.Image
      cachePolicy="memory-disk"
      contentFit="cover"
      recyclingKey={uri}
      source={{ uri }}
    />
  );
}

/** A small unframed circle for controls that already supply a surface. */
function BrandMark({
  artwork,
  initial,
  recyclingKey,
  size = 32,
}: {
  artwork?: BrandIconSource | { uri: string };
  initial: string;
  recyclingKey?: string;
  size?: number;
}) {
  const { theme } = useUniwind();
  const frame = { height: size, width: size };
  if (!artwork)
    return (
      <View className="items-center justify-center" style={frame}>
        <Typography.Caption emphasis="medium" tone="default">
          {initial}
        </Typography.Caption>
      </View>
    );
  const photo = 'uri' in artwork;
  const imageSize = photo ? size : size * (artwork.fit?.circle ?? 1);
  return (
    <View
      className="items-center justify-center overflow-hidden rounded-full border-continuous"
      style={frame}
    >
      <Image
        cachePolicy="memory-disk"
        contentFit={photo ? 'cover' : 'contain'}
        recyclingKey={photo ? artwork.uri : recyclingKey}
        source={photo ? artwork : artwork[theme === 'dark' ? 'dark' : 'light']}
        style={{ width: imageSize, height: imageSize }}
      />
    </View>
  );
}

function Logo({ source }: Pick<ImageProps, 'source'>) {
  return <Image accessibilityIgnoresInvertColors className="size-20 rounded-2xl" source={source} />;
}

function Signature({ source, children }: Pick<ImageProps, 'source'> & { children: ReactNode }) {
  return (
    <View className="items-center gap-4 py-6">
      <Logo source={source} />
      {children}
    </View>
  );
}

export const BrandAvatar = Object.assign(BrandFrame, {
  Logo,
  Signature,
  Icon: BrandAvatarIcon,
  Photo: BrandAvatarPhoto,
  Mark: BrandMark,
});
