import { useWindowDimensions } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { useThemeColor } from '../../utils/use-theme-color';
import { Image } from '../image';
import { Typography } from '../typography';

export type MentionIcon = { base64: string; tint: boolean };

function MentionMark({ icon }: { icon: MentionIcon }) {
  const color = useThemeColor('link');
  const { fontScale } = useWindowDimensions();
  const textStyle = useResolveClassNames('text-base');
  const iconSize = (textStyle.fontSize ?? 16) * fontScale;

  return (
    <Image
      accessible={false}
      accessibilityIgnoresInvertColors
      contentFit="cover"
      source={{ uri: `data:image/png;base64,${icon.base64}` }}
      style={{ width: iconSize, height: iconSize }}
      tintColor={icon.tint ? color : undefined}
    />
  );
}

export function InlineMention({ children, icon }: { children: string; icon?: MentionIcon }) {
  if (!icon) return <Typography.Span tone="link">{children}</Typography.Span>;

  return (
    <Typography.Span tone="link">
      <MentionMark icon={icon} />
      {'\u2009'}
      {children}
    </Typography.Span>
  );
}
