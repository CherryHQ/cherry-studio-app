import { Section } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { destinations } from '@/frontend/appShell/navigation/destinations';

/** Capability settings refer to the model provider instead of owning another copy of its keys. */
export function ProviderCredentialsLink({
  providerId,
  providerName,
}: {
  providerId: string;
  providerName: string;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Section.Item
      description={t('settings.provider.sharedCredentials', { provider: providerName })}
      label={t('settings.provider.apiService.apiKeys')}
      onPress={() => router.push(destinations.provider.detail({ providerId, providerName }))}
    />
  );
}
