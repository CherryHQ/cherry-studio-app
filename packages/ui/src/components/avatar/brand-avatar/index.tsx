import type { LucideIconComponent } from '@cherrystudio/app-icons';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

import type { BrandIconSource, IconSource } from '../../../icons/types';
import { useThemeColor } from '../../../utils/use-theme-color';
import { Image, type ImageProps, type ImageSource } from '../../image';
import { Typography } from '../../typography';
import { getBrandAvatarFallback } from '../brand-fallback';
import { Avatar } from '../components/avatar';
import { useAvatarContext } from '../hooks/use-avatar-context';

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

const SIZES = {
  small: { size: 24, radius: 'rounded-md' },
  default: { size: 40, radius: 'rounded-xl' },
  large: { size: 48, radius: 'rounded-2xl' },
} as const;

export type BrandTileProps = {
  glyph: LucideIconComponent;
  artwork?: { source: ImageSource | number; tint: boolean };
  scale?: number;
  size?: keyof typeof SIZES;
};

function BrandTile({ glyph: Glyph, artwork, scale = 0.6, size = 'default' }: BrandTileProps) {
  const foreground = useThemeColor('foreground');
  const dimensions = SIZES[size];
  const { borderRadius } = useResolveClassNames(dimensions.radius);
  return (
    <Avatar
      accessibilityElementsHidden
      accessibilityLabel=""
      accessible={false}
      className={`${dimensions.radius} border-continuous bg-card`}
      importantForAccessibility="no-hide-descendants"
      radius={typeof borderRadius === 'number' ? borderRadius : undefined}
      shape="rounded"
      size={dimensions.size}
    >
      {artwork ? (
        <Avatar.Image
          accessible={false}
          accessibilityIgnoresInvertColors
          contentFit="contain"
          scale={scale}
          source={artwork.source}
          tintColor={artwork.tint ? foreground : undefined}
        />
      ) : (
        <Glyph className="text-foreground" size={dimensions.size * scale} />
      )}
    </Avatar>
  );
}

function InlineMark({
  artwork,
  recyclingKey,
  rounded,
}: {
  artwork: IconSource;
  recyclingKey: string;
  rounded?: boolean;
}) {
  const { theme } = useUniwind();
  return (
    <Image
      cachePolicy="memory-disk"
      className={rounded ? 'size-5 shrink-0 rounded-sm' : 'size-5 shrink-0'}
      contentFit="contain"
      recyclingKey={recyclingKey}
      source={artwork[theme === 'dark' ? 'dark' : 'light']}
    />
  );
}

export type BrandAppIconProps = {
  accessibilityLabel?: string;
  fallbackIcon?: LucideIconComponent;
  label: string;
  size?: number;
  testID?: string;
  uri?: string | null;
};

function BrandAppIcon({
  accessibilityLabel,
  fallbackIcon: FallbackIcon,
  label,
  size = 36,
  testID,
  uri,
}: BrandAppIconProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const trimmed = label.trim();
  const showImage = Boolean(uri && failedUri !== uri);
  const radius = Math.round(size * 0.25);
  const fallback = getBrandAvatarFallback(trimmed);
  const glyph = trimmed
    ? /^[a-z]$/i.test(fallback.initial)
      ? fallback.initial.toUpperCase()
      : fallback.initial
    : null;

  return (
    <Avatar
      accessibilityLabel={accessibilityLabel ?? (trimmed || 'App')}
      className="bg-card"
      radius={radius}
      shape="rounded"
      size={size}
      testID={testID}
    >
      {showImage && uri ? (
        <Avatar.Image
          cachePolicy="memory-disk"
          contentFit="cover"
          onError={() => setFailedUri(uri)}
          recyclingKey={uri}
          source={{ uri }}
        />
      ) : (
        <Avatar.Fallback
          style={{ backgroundColor: fallback.backgroundColor }}
          textProps={{
            className: `font-semibold ${fallback.textClass}`,
            style: { fontSize: Math.round(size * 0.44) },
          }}
        >
          {glyph ??
            (FallbackIcon ? (
              <FallbackIcon className={fallback.textClass} size={Math.round(size * 0.5)} />
            ) : null)}
        </Avatar.Fallback>
      )}
    </Avatar>
  );
}

export const BrandAvatar = Object.assign(BrandFrame, {
  App: BrandAppIcon,
  InlineMark,
  Tile: BrandTile,
  Logo,
  Signature,
  Icon: BrandAvatarIcon,
  Photo: BrandAvatarPhoto,
  Mark: BrandMark,
});
