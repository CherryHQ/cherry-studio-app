import { BrandAvatar } from '@cherrystudio/ui/components';

import { useProviderAvatar } from '@/frontend/hooks/useProviderAvatar';

import { ProviderBrandAvatar } from '../ProviderBrandAvatar';

type ProviderAvatarProps = {
  /** Caller-supplied resolved photo URI (e.g. a cached remote Agent brand icon). */
  avatarUri?: string;
  logoKey?: string | null;
  presetProviderId?: string;
  providerId: string;
  providerName: string;
  /** Passed straight to {@link BrandAvatar}; lists keep the brand default. */
  shape?: 'circle' | 'rounded';
  builtinOnly?: boolean;
  size?: number;
};

/**
 * Provider logo with three-tier fallback (mirrors desktop `ProviderAvatar`):
 * ① uploaded/supplied avatar → ② built-in brand icon (`logoKey` / `resolveProviderIcon`) →
 * ③ first-character placeholder.
 */
export function ProviderAvatar({
  avatarUri,
  logoKey,
  presetProviderId,
  providerId,
  providerName,
  shape,
  size,
  builtinOnly,
}: ProviderAvatarProps) {
  const storedAvatarUri = useProviderAvatar(builtinOnly || avatarUri ? undefined : providerId);
  const resolvedAvatarUri = avatarUri ?? storedAvatarUri;

  if (resolvedAvatarUri) {
    return (
      <BrandAvatar label={providerName} shape={shape} size={size}>
        <BrandAvatar.Photo uri={resolvedAvatarUri} />
      </BrandAvatar>
    );
  }

  return (
    <ProviderBrandAvatar
      logoKey={logoKey}
      presetProviderId={presetProviderId}
      providerId={providerId}
      providerName={providerName}
      shape={shape}
      size={size}
    />
  );
}
