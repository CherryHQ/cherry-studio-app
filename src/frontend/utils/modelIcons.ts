import {
  type IconSource,
  resolveModelIcon,
  resolveModelToProviderIcon,
  resolveProviderIcon,
} from '@cherrystudio/ui/icons';
import { getLowerBaseModelName } from '@cherrystudio/universal/utils/model';

import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

let cloudSubscriptionIcon: IconSource | undefined;

/** Returns the Cherry Studio icon source for the managed subscription provider. */
export function getCloudSubscriptionIcon(): IconSource {
  cloudSubscriptionIcon ??= {
    dark: require('@/assets/icon-dark.png'),
    light: require('@/assets/cherry-studio-logo.png'),
  };
  return cloudSubscriptionIcon;
}

/** Resolves a provider icon, mapping the managed subscription provider to Cherry Studio's logo. */
export function resolveAppProviderIcon(providerId: string): IconSource | undefined {
  if (providerId === CLOUD_PROVIDER_ID) return getCloudSubscriptionIcon();
  return resolveProviderIcon(providerId);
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
) {
  // Match the model itself, not a gateway namespace or a transport-specific suffix.
  const baseModelId = getLowerBaseModelName(modelId);
  const makerIconSource = resolveModelToProviderIcon(baseModelId);
  const modelIconSource =
    artwork === 'brand' && makerIconSource ? undefined : resolveModelIcon(baseModelId);
  const modelDerivedIconSource = modelIconSource ?? makerIconSource;
  const iconSource =
    modelDerivedIconSource ??
    (providerId === undefined ? undefined : resolveAppProviderIcon(providerId));

  return { iconSource, isProviderFallback: modelDerivedIconSource === undefined, modelIconSource };
}
