import { ContentState, useToast } from '@cherrystudio/ui/components';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAuthorizationReturn } from '@/frontend/appShell/navigation';
import { useBackendModule } from '@/frontend/data';
import { PluginError } from '@/shared/contracts/plugins';
import { PluginIdSchema } from '@/shared/data/types/plugin';

/** Navigation fallback only. The method runtime consumes and validates the original URL. */
export function PluginCallbackScreen() {
  const { pluginId } = useLocalSearchParams<{ pluginId: string }>();
  const plugins = useBackendModule('plugins');
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useTranslation();

  useAuthorizationReturn((url) => {
    const parsed = PluginIdSchema.safeParse(pluginId);
    // Remove the callback query from navigation before any token exchange or network wait.
    if (!parsed.success) {
      router.replace('/plugins');
      return;
    }
    router.dismissTo({
      pathname: '/plugins/[pluginId]/connect',
      params: { pluginId: parsed.data },
    });
    if (!url) return;
    void plugins.authorization.receiveRedirect(parsed.data, url).catch((error: unknown) => {
      toast.show({
        label: t(`plugins.errors.${error instanceof PluginError ? error.reason : 'request'}`),
        variant: 'danger',
      });
    });
  });

  return <ContentState.Loading title={t('plugins.authorization.returning')} />;
}
