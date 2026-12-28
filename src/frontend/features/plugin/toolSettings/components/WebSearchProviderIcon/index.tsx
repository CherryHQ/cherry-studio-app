import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import { Glyph, BrandAvatar } from '@cherrystudio/ui/components';

import type { WebSearchProviderId } from '@/shared/data/types/webSearch';

import { resolveWebSearchProviderIcon } from '../../utils/providerIcons';

export function WebSearchProviderIcon({ providerId }: { providerId: WebSearchProviderId }) {
  const providerIcon = resolveWebSearchProviderIcon(providerId);

  return providerIcon ? (
    <BrandAvatar.InlineMark
      artwork={providerIcon}
      recyclingKey={providerId}
      rounded={providerId === 'fetch'}
    />
  ) : (
    // Keeps provider rows aligned when a provider ships no logo.
    <Glyph icon={GlobeIcon} size="control" tone="muted" fixed />
  );
}
