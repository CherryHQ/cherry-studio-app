import {
  type IconSource,
  resolveModelIcon,
  resolveModelToProviderIcon,
  resolveProviderIcon,
} from '@cherrystudio/ui/icons';
import { PROVIDER_ICONS, type ProviderIconKey } from '@cherrystudio/ui/icons/providers';
import { getLowerBaseModelName } from '@cherrystudio/universal/utils/model';

import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { parseProviderLogoKey } from '@/shared/utils/providerLogo';

export const CLOUD_SUBSCRIPTION_ICON: IconSource = {
  dark: require('@/assets/icon-dark.png'),
  light: require('@/assets/cherry-studio-logo.png'),
};

/** Resolves a provider icon, mapping the managed subscription provider to Cherry Studio's logo. */
export function resolveAppProviderIcon(providerId: string): IconSource | undefined {
  if (providerId === CLOUD_PROVIDER_ID) return CLOUD_SUBSCRIPTION_ICON;
  return resolveProviderIcon(providerId);
}

/**
 * Resolves a provider's built-in brand artwork.
 *
 * An explicit `logoKey` (`icon:<id>`) matches `PROVIDER_ICONS` verbatim so picking e.g. `doubao`
 * never remaps through `PROVIDER_ID_ALIASES` after saving; default provider fallback still uses
 * `resolveAppProviderIcon` (`presetProviderId ?? providerId`).
 */
export function resolveProviderBrandIcon(
  logoKey: string | null | undefined,
  presetProviderId?: string | null,
  providerId?: string,
): IconSource | undefined {
  const explicitIconId = parseProviderLogoKey(logoKey);
  if (explicitIconId) {
    return Object.prototype.hasOwnProperty.call(PROVIDER_ICONS, explicitIconId)
      ? PROVIDER_ICONS[explicitIconId as ProviderIconKey]
      : resolveProviderIcon(explicitIconId);
  }

  const fallbackId = presetProviderId ?? providerId;
  return fallbackId ? resolveAppProviderIcon(fallbackId) : undefined;
}

/**
 * A model's icon walks model icon → its maker's provider icon → the hosting
 * provider's built-in icon. `isProviderFallback` marks that last tier, where a
 * provider avatar the user uploaded outranks the built-in one.
 * Compact identity rows can prefer the maker's mark when it is available.
 */
export function resolveModelIconSources(
  modelId: string,
  providerId?: string,
  artwork: 'model' | 'brand' = 'model',
  providerLogoKey?: string | null,
) {
  // Match the model itself, not a gateway namespace or a transport-specific suffix.
  const baseModelId = getLowerBaseModelName(modelId);
  const makerIconSource = resolveModelToProviderIcon(baseModelId);
  const modelIconSource =
    artwork === 'brand' && makerIconSource ? undefined : resolveModelIcon(baseModelId);
  const modelDerivedIconSource = modelIconSource ?? makerIconSource;
  const iconSource =
    modelDerivedIconSource ??
    (providerLogoKey || providerId !== undefined
      ? resolveProviderBrandIcon(providerLogoKey, undefined, providerId)
      : undefined);

  return { iconSource, isProviderFallback: modelDerivedIconSource === undefined, modelIconSource };
}
