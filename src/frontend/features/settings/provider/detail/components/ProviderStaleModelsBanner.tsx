import { Button, CompactList } from '@cherrystudio/ui/components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { Model, UniqueModelId } from '@/shared/data/types/model';

import { useProtectedProviderModelIds } from '../../models/hooks/useProtectedProviderModelIds';
import { getRemovableModelIds } from '../../models/utils/providerModelPullPreview';

export type ProviderStaleModelsBannerProps = {
  isCleaning: boolean;
  onCleanup: (removableIds: readonly UniqueModelId[]) => Promise<boolean>;
  staleModels: readonly Model[];
};

/**
 * Inline stale-model cleanup banner shown above the model list when background sync detects
 * saved models no longer returned by the provider's live `/models` endpoint. Protected default
 * models remain excluded from cleanup.
 */
export function ProviderStaleModelsBanner({
  isCleaning,
  onCleanup,
  staleModels,
}: ProviderStaleModelsBannerProps) {
  const { t } = useTranslation();
  const protectedIds = useProtectedProviderModelIds();
  const removableIds = useMemo(
    () => getRemovableModelIds(staleModels, protectedIds),
    [protectedIds, staleModels],
  );

  if (staleModels.length === 0) {
    return null;
  }

  const canCleanup = removableIds.length > 0;

  return (
    <CompactList.Warning
      testID="provider-stale-models-banner"
      message={t('settings.provider.detail.staleModelsFound', { count: staleModels.length })}
      description={canCleanup ? undefined : t('settings.provider.detail.allStaleProtected')}
      action={
        canCleanup ? (
          <Button
            accessibilityLabel={t('settings.provider.detail.cleanupStaleButton', {
              count: removableIds.length,
            })}
            disabled={isCleaning}
            loading={isCleaning}
            onPress={() => void onCleanup(removableIds)}
            size="xs"
            testID="provider-stale-models-cleanup"
            variant="ghost"
          >
            {t('settings.provider.detail.cleanupAction')}
          </Button>
        ) : undefined
      }
    />
  );
}
