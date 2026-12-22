import { BrandAvatar } from '@cherrystudio/ui/components';

import { providerArtwork, resolveProviderBrandIcon } from '@/frontend/utils/modelIcons';

type ProviderBrandAvatarProps = {
  logoKey?: string | null;
  presetProviderId?: string;
  providerId: string;
  providerName: string;
  shape?: 'circle' | 'rounded';
  size?: number;
  testID?: string;
};

/**
 * Provider brand logo with the app-wide built-in-icon → generated-initial
 * fallback. Custom uploaded photos stay feature-owned because their storage is
 * settings data, while this presentation is shared by any provider surface.
 */
export function ProviderBrandAvatar({
  logoKey,
  presetProviderId,
  providerId,
  providerName,
  shape,
  size,
  testID,
}: ProviderBrandAvatarProps) {
  const iconSource = resolveProviderBrandIcon(logoKey, presetProviderId, providerId);

  return (
    <BrandAvatar label={providerName} shape={shape} size={size} testID={testID}>
      {iconSource ? (
        <BrandAvatar.Icon recyclingKey={providerId} source={providerArtwork(iconSource)} />
      ) : undefined}
    </BrandAvatar>
  );
}
