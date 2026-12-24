import { ContentState, useToast } from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

import { useAuthorizationReturn } from '@/frontend/appShell/navigation';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';

import { refreshAccountProvider } from '../components/ProviderAccount';

export function ProviderAccountCallbackScreen() {
  const accounts = useBackendModule('providers').accounts;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { t } = useI18n();

  useAuthorizationReturn((url) => {
    const returnToForm = router.canGoBack();
    // Capture the original URL, then remove codes and state from navigation before exchanging them.
    if (returnToForm) router.back();
    else router.replace('/settings/provider');
    if (!url) return;
    void accounts
      .receiveRedirect(url)
      .then(async (providerId) => {
        if (!providerId) return;
        await refreshAccountProvider(queryClient, accounts, providerId);
        if (!returnToForm) {
          router.replace(destinations.provider.detail({ providerId }));
        }
      })
      .catch((error: unknown) => {
        toast.show({
          label: t(
            `settings.provider.account.errors.${error instanceof ProviderAccountError ? error.reason : 'request'}`,
          ),
          variant: 'danger',
        });
      });
  });

  return <ContentState.Loading title={t('settings.provider.account.returning')} />;
}
