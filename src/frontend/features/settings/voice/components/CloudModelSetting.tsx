import type { SectionItemPressProps } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useBackendModule, usePreference } from '@/frontend/data';
import type { VoiceCapability, VoiceVendorId } from '@/shared/contracts/voice';

import { useVoiceSettingSave } from '../hooks/useVoiceSettingSave';
import { VoiceOptionSetting } from './VoiceOptionSetting';
import { filterVoiceModels } from './voiceSettingsCatalog';

export function VoiceModelPicker({
  capability,
  onValueChange,
  value,
  vendorId,
  ...pressProps
}: SectionItemPressProps & {
  capability: VoiceCapability | 'call';
  onValueChange: (modelId: string) => void;
  value: string;
  vendorId: VoiceVendorId;
}) {
  const { t } = useTranslation();
  const voice = useBackendModule('voice');
  const models = useQuery({
    queryKey: ['voice', 'models', vendorId],
    queryFn: ({ signal }) => voice.listVoiceModels(vendorId, { signal }),
  });
  const options = [
    { value: '', label: t('settings.voice.selection.default') },
    ...filterVoiceModels(models.data ?? [], vendorId, capability).map(({ id, name }) => ({
      value: id,
      label: name,
    })),
  ];
  const unavailable = models.data && !options.some((option) => option.value === value);
  return (
    <VoiceOptionSetting
      {...pressProps}
      description={
        models.isError
          ? t('settings.voice.loadModelsFailed')
          : models.isPending
            ? t('settings.voice.model.checking')
            : unavailable
              ? t('settings.voice.unavailableSelection')
              : undefined
      }
      disabled={models.isPending}
      label={t('settings.voice.model.title')}
      onRetry={models.isError ? () => void models.refetch() : undefined}
      onValueChange={onValueChange}
      options={options}
      value={value}
    />
  );
}
VoiceModelPicker.sectionItem = true as const;

export function CloudModelSetting({
  capability,
  vendorId,
  ...pressProps
}: SectionItemPressProps & { capability: VoiceCapability; vendorId: VoiceVendorId }) {
  const [models, setModels] = usePreference('feature.voice.cloud_models');
  const save = useVoiceSettingSave();
  return (
    <VoiceModelPicker
      {...pressProps}
      capability={capability}
      key={vendorId}
      onValueChange={(value) => {
        const vendorModels = { ...models[vendorId] };
        const next = { ...models };
        if (value) vendorModels[capability] = value;
        else delete vendorModels[capability];
        if (Object.keys(vendorModels).length) next[vendorId] = vendorModels;
        else delete next[vendorId];
        save(setModels(next));
      }}
      value={models[vendorId]?.[capability] ?? ''}
      vendorId={vendorId}
    />
  );
}
CloudModelSetting.sectionItem = true as const;
