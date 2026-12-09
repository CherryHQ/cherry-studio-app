import { Section } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { VoiceVendorId } from '@/shared/contracts/voice';

import { useVoiceAccounts } from '../hooks/useVoiceAccounts';
import {
  describeVoiceAccount,
  VOICE_VENDOR_IDS,
  VOICE_VENDOR_SETTINGS,
} from './voiceSettingsCatalog';

export function VoiceServicesSection({
  onConfigure,
}: {
  onConfigure: (vendor: VoiceVendorId) => void;
}) {
  const { t } = useTranslation();
  const accounts = useVoiceAccounts();
  return (
    <Section title={t('settings.voice.services.title')}>
      {VOICE_VENDOR_IDS.map((vendor) => (
        <Section.Item
          description={describeVoiceAccount(t, accounts.data, vendor, accounts.isError)}
          key={vendor}
          label={t(VOICE_VENDOR_SETTINGS[vendor].labelKey)}
          onPress={() => onConfigure(vendor)}
        />
      ))}
      {accounts.isError ? (
        <Section.Item label={t('common.retry')} onPress={() => void accounts.refetch()} />
      ) : null}
    </Section>
  );
}
