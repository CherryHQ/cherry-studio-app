import { BrandAvatar } from '@cherrystudio/ui/components';

import { useProviderAvatar } from '@/frontend/hooks/useProviderAvatar';
import { providerArtwork, resolveModelIconSources } from '@/frontend/utils/modelIcons';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

type ModelAvatarProps = {
  /** Compact identity rows prefer the maker's mark over model-specific artwork. */
  artwork?: 'model' | 'brand';
  model: Pick<Model, 'modelId' | 'name' | 'providerId'> & { id?: string };
  /** Canonical model ID hint when `model.modelId` is a runtime alias (e.g. local CLI models). */
  iconModelId?: string;
  /** Optional provider metadata refines custom-provider icon resolution. */
  provider?: Pick<Provider, 'id' | 'logoKey' | 'presetProviderId'>;
  /** Caller-supplied fallback photo URI used when neither model nor built-in provider icons match. */
  fallbackAvatarUri?: string;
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
  iconModelId,
  provider,
  fallbackAvatarUri,
  builtinOnly,
  size,
}: ModelAvatarProps) {
  const { iconSource, isProviderFallback, modelIconSource } = resolveModelIconSources(
    iconModelId ?? model.modelId,
    provider?.presetProviderId ?? provider?.id ?? model.providerId,
    artwork,
    provider?.logoKey,
  );
  const providerAvatarUri = useProviderAvatar(
    isProviderFallback && !builtinOnly ? (provider?.id ?? model.providerId) : undefined,
  );
  const photoUri = isProviderFallback
    ? (providerAvatarUri ?? (!iconSource ? fallbackAvatarUri : undefined))
    : undefined;

  return (
    <BrandAvatar label={model.name} size={size}>
      {photoUri ? (
        <BrandAvatar.Photo uri={photoUri} />
      ) : iconSource ? (
        <BrandAvatar.Icon
          recyclingKey={model.id ?? JSON.stringify([model.providerId, model.modelId])}
          source={modelIconSource ? iconSource : providerArtwork(iconSource)}
        />
      ) : undefined}
    </BrandAvatar>
  );
}
