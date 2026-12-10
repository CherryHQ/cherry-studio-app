import { Section, type SectionItemPressProps } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useBackendModule, usePreference } from '@/frontend/data';
import type { VoiceCallRoute, VoiceCallVendorId } from '@/shared/contracts/voice';

import { useVoiceAccounts } from '../hooks/useVoiceAccounts';
import { useVoiceSettingSave } from '../hooks/useVoiceSettingSave';
import { VoiceModelPicker } from './CloudModelSetting';
import { VoiceOptionSetting } from './VoiceOptionSetting';
import { describeVoiceAccount, VOICE_VENDOR_SETTINGS } from './voiceSettingsCatalog';

const CALL_VENDORS = [
  'openai',
  'gemini',
  'volcengine',
] as const satisfies readonly VoiceCallVendorId[];
const CALL_ROUTES = [
  { value: 'speaker', labelKey: 'settings.voice.call.route.speaker' },
  { value: 'earpiece', labelKey: 'settings.voice.call.route.earpiece' },
  { value: 'bluetooth', labelKey: 'settings.voice.call.route.bluetooth' },
] as const satisfies readonly { value: VoiceCallRoute; labelKey: string }[];

function CallModelSetting({
  vendor,
  ...pressProps
}: SectionItemPressProps & { vendor: VoiceCallVendorId }) {
  const [models, setModels] = usePreference('feature.voice.call_model');
  const save = useVoiceSettingSave();
  return (
    <VoiceModelPicker
      {...pressProps}
      capability="call"
      key={vendor}
      onValueChange={(id) => {
        const next = { ...models };
        if (id) next[vendor] = id;
        else delete next[vendor];
        save(setModels(next));
      }}
      value={models[vendor] ?? ''}
      vendorId={vendor}
    />
  );
}
CallModelSetting.sectionItem = true as const;

function CallVoiceSetting({
  vendor,
  ...pressProps
}: SectionItemPressProps & { vendor: VoiceCallVendorId }) {
  const { t } = useTranslation();
  const voice = useBackendModule('voice');
  const [selectedVoices, setVoices] = usePreference('feature.voice.call_voice');
  const save = useVoiceSettingSave();
  const voices = useQuery({
    queryKey: ['voice', 'vendor-voices', vendor],
    queryFn: ({ signal }) => voice.listVendorVoices(vendor, { signal }),
  });
  const value = selectedVoices[vendor] ?? '';
  const options = [
    { value: '', label: t('settings.voice.selection.default') },
    ...(voices.data ?? []).map(({ id, name }) => ({ value: id, label: name })),
  ];
  return (
    <VoiceOptionSetting
      {...pressProps}
      description={
        voices.isError
          ? t('settings.voice.loadVoicesFailed')
          : voices.isPending
            ? t('settings.voice.model.checking')
            : !options.some((option) => option.value === value)
              ? t('settings.voice.unavailableSelection')
              : undefined
      }
      disabled={voices.isPending}
      key={vendor}
      label={t('settings.voice.voice')}
      onRetry={voices.isError ? () => void voices.refetch() : undefined}
      onValueChange={(id) => {
        const next = { ...selectedVoices };
        if (id) next[vendor] = id;
        else delete next[vendor];
        save(setVoices(next));
      }}
      options={options}
      value={value}
    />
  );
}
CallVoiceSetting.sectionItem = true as const;

export function VoiceCallSettingsSection() {
  const { t } = useTranslation();
  const accounts = useVoiceAccounts();
  const save = useVoiceSettingSave();
  const [vendor, setVendor] = usePreference('feature.voice.call_vendor');
  const [route, setRoute] = usePreference('feature.voice.call_route');
  const [delegation, setDelegation] = usePreference('feature.voice.call_delegation');
  const vendorOption = (value: VoiceCallVendorId) => ({
    value,
    label: t(VOICE_VENDOR_SETTINGS[value].labelKey),
    description: describeVoiceAccount(t, accounts.data, value, accounts.isError),
  });

  return (
    <Section title={t('settings.voice.call.title')}>
      <VoiceOptionSetting
        description={describeVoiceAccount(t, accounts.data, vendor, accounts.isError)}
        label={t('settings.voice.call.vendor')}
        onValueChange={(value) => save(setVendor(value))}
        options={CALL_VENDORS.map(vendorOption)}
        value={vendor}
      />
      <CallModelSetting vendor={vendor} />
      <CallVoiceSetting vendor={vendor} />
      {vendor !== 'volcengine' ? (
        <Section.SwitchItem
          label={t('settings.voice.call.delegation')}
          onValueChange={(value) => save(setDelegation(value))}
          value={delegation}
        />
      ) : null}
      <VoiceOptionSetting
        label={t('settings.voice.call.route')}
        onValueChange={(value) => save(setRoute(value))}
        options={CALL_ROUTES.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
        value={route}
      />
    </Section>
  );
}
