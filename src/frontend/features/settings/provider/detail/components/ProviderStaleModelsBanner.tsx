import { Button, CompactList } from '@cherrystudio/ui/components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { Model, UniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import { ProviderModelRow } from '../../models/components/ProviderModelRow';
import { useProtectedProviderModelIds } from '../../models/hooks/useProtectedProviderModelIds';
import {
  getDuplicateModelNames,
  getProviderModelIdDisplay,
} from '../../models/utils/providerModelIdentifier';
import { getRemovableModelIds } from '../../models/utils/providerModelPullPreview';

export type ProviderStaleModelsBannerProps = {
  isCleaning: boolean;
  onCleanup: (removableIds: readonly UniqueModelId[]) => Promise<boolean>;
  provider: Provider | undefined;
  staleModels: readonly Model[];
};

/**
 * Inline stale-model cleanup banner shown above the model list when background sync detects
 * saved models no longer returned by the provider's live `/models` endpoint. Protected default
 * models remain clearly marked and are excluded from cleanup.
 */
export function ProviderStaleModelsBanner({
  isCleaning,
  onCleanup,
  provider,
  staleModels,
}: ProviderStaleModelsBannerProps) {
  const { t } = useTranslation();
  const protectedIds = useProtectedProviderModelIds();
  const duplicateModelNames = useMemo(() => getDuplicateModelNames(staleModels), [staleModels]);
  const removableIds = useMemo(
    () => getRemovableModelIds(staleModels, protectedIds),
    [protectedIds, staleModels],
  );

  if (staleModels.length === 0) {
    return null;
  }

  return (
    <CompactList.Warning
      testID="provider-stale-models-banner"
      toggleTestID="provider-stale-models-toggle"
      message={t('settings.provider.detail.staleModelsFound', { count: staleModels.length })}
      collapseLabel={t('settings.provider.detail.collapse')}
      expandLabel={t('settings.provider.detail.cleanupAction')}
      disabled={isCleaning}
      action={
        <Button
          disabled={isCleaning || removableIds.length === 0}
          loading={isCleaning}
          onPress={() => void onCleanup(removableIds)}
          size="sm"
          testID="provider-stale-models-cleanup-confirm"
          variant="destructive"
        >
          {removableIds.length > 0
            ? t('settings.provider.detail.cleanupStaleButton', {
                count: removableIds.length,
              })
            : t('settings.provider.detail.allStaleProtected')}
        </Button>
      }
    >
      {staleModels.map((model) => {
        const isProtected = protectedIds.has(model.id);
        return (
          <ProviderModelRow
            key={model.id}
            model={model}
            modelIdDisplay={getProviderModelIdDisplay(model, duplicateModelNames)}
            provider={provider}
            statusLabel={
              isProtected
                ? t('settings.provider.models.management.defaultProtected')
                : t('settings.provider.models.pullMissingSection')
            }
            tone={isProtected ? 'default' : 'struck'}
            variant="management"
          />
        );
      })}
    </CompactList.Warning>
  );
}
