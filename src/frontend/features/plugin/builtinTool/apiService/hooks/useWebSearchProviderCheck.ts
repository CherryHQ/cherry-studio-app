import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type {
  WebSearchCapability,
  WebSearchProviderId,
  WebSearchProviderOverride,
} from '@/shared/data/types/webSearch';

/** Checks the settings on screen, saved or not, with one real lookup. */
export function useWebSearchProviderCheck(
  providerId: WebSearchProviderId,
  capability: WebSearchCapability,
) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { alert } = useAlert();
  const webSearch = useBackendModule('webSearch');
  const { isRunning: isChecking, run } = useAsyncAction();

  const startCheck = async (override: WebSearchProviderOverride) => {
    const outcome = await run(() => webSearch.checkProvider({ capability, override, providerId }));

    if (outcome.status === 'completed') {
      const result = outcome.value;
      if (result.valid) {
        toast.show({ label: t('settings.websearch.provider.checkSuccess'), variant: 'success' });
      } else {
        alert.show({
          description: result.error || t('settings.websearch.provider.checkFailed'),
          title: t('settings.websearch.provider.checkFailed'),
        });
      }
    } else if (outcome.status === 'failed') {
      const error = outcome.error;
      alert.show({
        description:
          error instanceof Error ? error.message : t('settings.websearch.provider.checkFailed'),
        title: t('settings.websearch.provider.checkFailed'),
      });
    }
  };

  return { isChecking, startCheck };
}
