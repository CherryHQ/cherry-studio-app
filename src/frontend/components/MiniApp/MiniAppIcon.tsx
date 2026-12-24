import BoxIcon from '@cherrystudio/app-icons/icons/box';
import { Avatar } from '@cherrystudio/ui/components';

export type MiniAppIconVariant = 'row' | 'header';

const MINI_APP_ICON_SIZES: Record<MiniAppIconVariant, number> = {
  row: 36,
  header: 48,
};

export type MiniAppIconProps = {
  iconDataUrl?: string | null;
  name: string;
  variant?: MiniAppIconVariant;
  accessibilityLabel?: string;
};

function fallbackGlyph(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const first = Array.from(trimmed)[0];
  if (!first) return null;
  return /^[a-z]$/i.test(first) ? first.toUpperCase() : first;
}

export function MiniAppIcon({
  iconDataUrl,
  name,
  variant = 'row',
  accessibilityLabel,
}: MiniAppIconProps) {
  const size = MINI_APP_ICON_SIZES[variant];
  const radius = Math.round(size * 0.25);
  const glyph = fallbackGlyph(name);

  return (
    <Avatar
      accessibilityLabel={accessibilityLabel ?? name}
      radius={radius}
      shape="rounded"
      size={size}
    >
      {iconDataUrl ? (
        <Avatar.Image contentFit="cover" source={{ uri: iconDataUrl }} />
      ) : (
        <Avatar.Fallback>{glyph ?? <BoxIcon />}</Avatar.Fallback>
      )}
    </Avatar>
  );
}
