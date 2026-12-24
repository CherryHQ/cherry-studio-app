import { BrandAvatar } from '@cherrystudio/ui/components';

import { useProviderAvatar } from '@/frontend/hooks/useProviderAvatar';
import { providerArtwork, resolveModelIconSources } from '@/frontend/utils/modelIcons';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

type ModelPickerIconProps = {
  model: Pick<Model, 'modelId' | 'name' | 'providerId'> & { id?: string };
  /** Absent while the model's provider is still loading; the initial stands in. */
  provider?: Pick<Provider, 'id' | 'logoKey' | 'presetProviderId'>;
  builtinOnly?: boolean;
  size?: number;
};

export function ModelPickerIcon({ model, provider, builtinOnly, size }: ModelPickerIconProps) {
  const { iconSource, isProviderFallback, modelIconSource } = resolveModelIconSources(
    model.modelId,
    provider?.presetProviderId ?? provider?.id ?? (builtinOnly ? model.providerId : undefined),
    'model',
    provider?.logoKey,
  );
  const providerAvatarUri = useProviderAvatar(
    builtinOnly ? undefined : (provider?.id ?? model.providerId),
  );

  const artwork =
    isProviderFallback && providerAvatarUri
      ? { uri: providerAvatarUri }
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
