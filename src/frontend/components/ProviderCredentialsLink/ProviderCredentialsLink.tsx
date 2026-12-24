import { Section } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useI18n } from '@/frontend/i18n';

/** Capability settings refer to the model provider instead of owning another copy of its keys. */
export function ProviderCredentialsLink({
  providerId,
  providerName,
}: {
  providerId: string;
  providerName: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Section.Item
      description={t('settings.provider.sharedCredentials', { provider: providerName })}
      label={t('settings.provider.apiService.apiKeys')}
      onPress={() => router.push(destinations.provider.detail({ providerId, providerName }))}
    />
  );
}
