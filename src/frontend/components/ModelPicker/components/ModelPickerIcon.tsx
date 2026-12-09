import { Image } from '@cherrystudio/ui/components';
import { Text, View } from 'react-native';
import { useUniwind } from 'uniwind';

import { getBrandAvatarIconDisplayConfig } from '@/frontend/components/Avatar';
import { useProviderAvatar } from '@/frontend/hooks/useProviderAvatar';
import { resolveModelIconSources } from '@/frontend/utils/modelIcons';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { resolveProviderIconId } from '@/shared/utils/providerLogo';

type ModelPickerIconProps = {
  model: Pick<Model, 'modelId' | 'name' | 'providerId'> & { id?: string };
  /** Absent while the model's provider is still loading; the initial stands in. */
  provider?: Pick<Provider, 'id' | 'logoKey' | 'presetProviderId'>;
  builtinOnly?: boolean;
  size?: number;
};

export function ModelPickerIcon({ model, provider, builtinOnly, size = 32 }: ModelPickerIconProps) {
  const { theme } = useUniwind();
  const iconTheme = theme === 'dark' ? 'dark' : 'light';
  const { iconSource, isProviderFallback, modelIconSource } = resolveModelIconSources(
    model.modelId,
    resolveProviderIconId(
      provider?.logoKey,
      provider?.presetProviderId,
      provider?.id ?? (builtinOnly ? model.providerId : undefined),
    ),
  );
  const providerAvatarUri = useProviderAvatar(
    builtinOnly ? undefined : (provider?.id ?? model.providerId),
  );
  const imageSize =
    !modelIconSource && iconSource
      ? size * getBrandAvatarIconDisplayConfig(iconSource, 'circle').scale
      : size;
  const avatarInitial = model.name.trim().charAt(0).toUpperCase() || 'M';
  const frameStyle = {
    height: size,
    width: size,
  };

  if (isProviderFallback && providerAvatarUri) {
    return (
      <View className="overflow-hidden rounded-full border-continuous" style={frameStyle}>
        <Image
          cachePolicy="memory-disk"
          contentFit="cover"
          recyclingKey={providerAvatarUri}
          source={{ uri: providerAvatarUri }}
          style={frameStyle}
        />
      </View>
    );
  }

  if (iconSource) {
    return (
      <View
        className="items-center justify-center overflow-hidden rounded-full border-continuous"
        style={frameStyle}
      >
        <Image
          cachePolicy="memory-disk"
          contentFit="contain"
          recyclingKey={model.id ?? JSON.stringify([model.providerId, model.modelId])}
          source={iconSource[iconTheme]}
          style={{
            height: imageSize,
            width: imageSize,
          }}
        />
      </View>
    );
  }

  return (
    <View className="items-center justify-center" style={frameStyle}>
      <Text className="font-medium text-foreground text-xs">{avatarInitial}</Text>
    </View>
  );
}
