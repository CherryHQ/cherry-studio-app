import { useProviderAvatar } from '@/frontend/hooks/useProviderAvatar';
import { resolveModelIconSources } from '@/frontend/utils/modelIcons';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { resolveProviderIconId } from '@/shared/utils/providerLogo';

import { BrandAvatar, BrandAvatarIcon, BrandAvatarPhoto } from './BrandAvatar';

type ModelAvatarProps = {
  /** Compact identity rows prefer the maker's mark over model-specific artwork. */
  artwork?: 'model' | 'brand';
  model: Pick<Model, 'modelId' | 'name' | 'providerId'> & { id?: string };
  /** Optional provider metadata refines custom-provider icon resolution. */
  provider?: Pick<Provider, 'id' | 'logoKey' | 'presetProviderId'>;
  builtinOnly?: boolean;
  size?: number;
};

/**
 * A model's logo in the same square, hairline-framed shape a provider gets, so a
 * list of models and a list of providers read as the same kind of thing.
 *
 * The round `ModelPickerIcon` still draws the assistant screens, where a model
 * appears one at a time rather than in a column; the two shapes coexist rather
 * than becoming one component with a shape switch.
 */
export function ModelAvatar({
  artwork = 'model',
  model,
  provider,
  builtinOnly,
  size,
}: ModelAvatarProps) {
  const providerIconId = resolveProviderIconId(
    provider?.logoKey,
    provider?.presetProviderId,
    provider?.id ?? model.providerId,
  );
  const { iconSource, isProviderFallback, modelIconSource } = resolveModelIconSources(
    model.modelId,
    providerIconId,
    artwork,
  );
  const providerAvatarUri = useProviderAvatar(
    isProviderFallback && !builtinOnly ? (provider?.id ?? model.providerId) : undefined,
  );
  const frameProps = { label: model.name, ...(size !== undefined && { size }) };

  if (isProviderFallback && providerAvatarUri) {
    return (
      <BrandAvatar {...frameProps}>
        <BrandAvatarPhoto uri={providerAvatarUri} />
      </BrandAvatar>
    );
  }

  if (!iconSource) {
    return <BrandAvatar {...frameProps} />;
  }

  return (
    <BrandAvatar {...frameProps}>
      <BrandAvatarIcon
        displayContext={modelIconSource ? undefined : 'provider'}
        recyclingKey={model.id ?? JSON.stringify([model.providerId, model.modelId])}
        source={iconSource}
      />
    </BrandAvatar>
  );
}
