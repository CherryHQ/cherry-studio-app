import BoxIcon from '@cherrystudio/app-icons/icons/box';
import { BrandAvatar } from '@cherrystudio/ui/components';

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

export function MiniAppIcon({
  iconDataUrl,
  name,
  variant = 'row',
  accessibilityLabel,
}: MiniAppIconProps) {
  return (
    <BrandAvatar.App
      accessibilityLabel={accessibilityLabel ?? name}
      fallbackIcon={BoxIcon}
      label={name}
      size={MINI_APP_ICON_SIZES[variant]}
      uri={iconDataUrl}
    />
  );
}
