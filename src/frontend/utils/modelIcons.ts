import {
  type BrandIconSource,
  fitProviderIcon,
  type IconSource,
  resolveModelIcon,
  resolveModelToProviderIcon,
  resolveProviderIcon,
} from '@cherrystudio/ui/icons';
import { PROVIDER_ICONS, type ProviderIconKey } from '@cherrystudio/ui/icons/providers';
import { getLowerBaseModelName } from '@cherrystudio/universal/utils/model';

import { getAppLogo } from '@/frontend/appShell/branding';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { parseProviderLogoKey } from '@/shared/utils/providerLogo';

let cachedCloudProviderLogo: unknown;
let cachedCloudProviderIconSource: IconSource | undefined;

export function getCloudProviderIconSource(): IconSource | undefined {
  const logo = getAppLogo();
  if (logo === undefined) return undefined;
  if (logo !== cachedCloudProviderLogo || !cachedCloudProviderIconSource) {
    cachedCloudProviderLogo = logo;
    cachedCloudProviderIconSource = { light: logo, dark: logo };
  }
  return cachedCloudProviderIconSource;
}

// The runtime app logo already fills its canvas. Only built-in provider artwork needs fitting.
export function providerArtwork(icon: IconSource): BrandIconSource {
  return icon === cachedCloudProviderIconSource ? icon : fitProviderIcon(icon);
}

/**
 * Resolves a provider's built-in brand artwork.
 *
 * An explicit `logoKey` (`icon:<id>`) matches `PROVIDER_ICONS` verbatim so picking e.g. `doubao`
 * never remaps through `PROVIDER_ID_ALIASES` after saving; default provider fallback still uses
 * `resolveProviderIcon` (`presetProviderId ?? providerId`).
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
  if (fallbackId === CLOUD_PROVIDER_ID) {
    return getCloudProviderIconSource() ?? resolveProviderIcon(fallbackId);
  }
  return fallbackId ? resolveProviderIcon(fallbackId) : undefined;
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
  const isCloudAutoModel = providerId === CLOUD_PROVIDER_ID && baseModelId === 'auto';
  const modelIconSource = isCloudAutoModel
    ? PROVIDER_ICONS.cherry
    : artwork === 'brand' && makerIconSource
      ? undefined
      : resolveModelIcon(baseModelId);
  const modelDerivedIconSource = modelIconSource ?? makerIconSource;
  const iconSource =
    modelDerivedIconSource ??
    (providerLogoKey || providerId !== undefined
      ? resolveProviderBrandIcon(providerLogoKey, undefined, providerId)
      : undefined);

  return { iconSource, isProviderFallback: modelDerivedIconSource === undefined, modelIconSource };
}
