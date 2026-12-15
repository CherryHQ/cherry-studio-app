import type { VoiceVendorId } from '@cherrystudio/voice-runtime/contracts';

import { useModels, useProviders } from '@/frontend/hooks/chat';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import {
  getProviderVoiceVendor,
  getRealtimeVoiceVendor,
  supportsCloudVoiceModel,
  type CloudVoiceCapability,
} from '@/shared/utils/voiceModelSupport';

export type CloudVoiceModelOption = {
  value: UniqueModelId;
  label: string;
  description: string;
  vendor: VoiceVendorId;
};

export function cloudVoiceModelOptions(
  models: readonly Model[],
  providers: readonly Provider[],
  capability: CloudVoiceCapability,
): CloudVoiceModelOption[] {
  const byId = new Map(
    providers.filter((provider) => provider.isEnabled).map((provider) => [provider.id, provider]),
  );
  return models.flatMap((model) => {
    const provider = byId.get(model.providerId);
    const vendor = provider
      ? capability === 'realtime'
        ? getRealtimeVoiceVendor(provider)
        : getProviderVoiceVendor(provider)
      : undefined;
    if (
      !provider ||
      !vendor ||
      !model.isEnabled ||
      model.isHidden ||
      !supportsCloudVoiceModel(vendor, model, capability)
    )
      return [];
    return [{ value: model.id, label: model.name, description: provider.name, vendor }];
  });
}

export function useCloudVoiceModels() {
  const { models, modelsQuery } = useModels({ enabled: true });
  const { providers, providersQuery } = useProviders({ enabled: true });
  return {
    dictation: cloudVoiceModelOptions(models, providers, 'dictation'),
    speech: cloudVoiceModelOptions(models, providers, 'speech'),
    realtime: cloudVoiceModelOptions(models, providers, 'realtime'),
    loading: modelsQuery.isPending || providersQuery.isPending,
    error: modelsQuery.isError || providersQuery.isError,
    refresh: () => Promise.all([modelsQuery.refetch(), providersQuery.refetch()]),
  };
}
