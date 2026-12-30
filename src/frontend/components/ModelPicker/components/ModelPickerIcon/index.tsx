import { BrandAvatar } from '@cherrystudio/ui/components';

import { useProviderAvatar } from '@/frontend/hooks/useProviderAvatar';
import { providerArtwork, resolveModelIconSources } from '@/frontend/utils/modelIcons';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

type ModelPickerIconProps = {
  model: Pick<Model, 'modelId' | 'name' | 'providerId'> & { id?: string };
  /** Canonical model ID hint when `model.modelId` is a runtime alias (e.g. local CLI models). */
  iconModelId?: string;
  /** Absent while the model's provider is still loading; the initial stands in. */
  provider?: Pick<Provider, 'id' | 'logoKey' | 'presetProviderId'>;
  /** Caller-supplied fallback photo URI used when neither model nor built-in provider icons match. */
  fallbackAvatarUri?: string;
  builtinOnly?: boolean;
  size?: number;
};

export function ModelPickerIcon({
  model,
  iconModelId,
  provider,
  fallbackAvatarUri,
  builtinOnly,
  size,
}: ModelPickerIconProps) {
  const { iconSource, isProviderFallback, modelIconSource } = resolveModelIconSources(
    iconModelId ?? model.modelId,
    provider?.presetProviderId ?? provider?.id ?? (builtinOnly ? model.providerId : undefined),
    'model',
    provider?.logoKey,
  );
  const providerAvatarUri = useProviderAvatar(
    builtinOnly ? undefined : (provider?.id ?? model.providerId),
  );
  const photoUri = isProviderFallback
    ? (providerAvatarUri ?? (!iconSource ? fallbackAvatarUri : undefined))
    : undefined;

  const artwork = photoUri
    ? { uri: photoUri }
    : iconSource && !modelIconSource
      ? providerArtwork(iconSource)
      : iconSource;
  return (
    <BrandAvatar.Mark
      artwork={artwork}
      initial={model.name.trim().charAt(0).toUpperCase() || 'M'}
      recyclingKey={model.id ?? JSON.stringify([model.providerId, model.modelId])}
      size={size}
    />
  );
}
