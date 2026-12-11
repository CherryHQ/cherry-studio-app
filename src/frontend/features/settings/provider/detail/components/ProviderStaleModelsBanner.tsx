import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Button, DisclosureContent } from '@cherrystudio/ui/components';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useModelSettingSelections } from '@/frontend/components/ModelPicker';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import { ProviderModelRow } from '../../models/components/ProviderModelRow';
import { partitionStaleModels } from '../utils/providerDetailAutoSync';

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
  const [isExpanded, setIsExpanded] = useState(false);
  const { selections } = useModelSettingSelections();
  const protectedIds = useMemo(
    () => new Set(Object.values(selections).filter((id): id is UniqueModelId => id !== null)),
    [selections],
  );
  const { removableIds } = useMemo(
    () => partitionStaleModels(staleModels, protectedIds),
    [protectedIds, staleModels],
  );

  if (staleModels.length === 0) {
    return null;
  }

  return (
    <View
      className="mx-4 mb-2 rounded-2xl border border-warning-border bg-warning-subtle px-3.5 py-2.5"
      testID="provider-stale-models-banner"
    >
      <View className="flex-row items-center gap-2">
        <TriangleAlertIcon className="size-4 shrink-0 text-warning-subtle-foreground" />
        <Text
          className="min-w-0 flex-1 text-sm font-medium text-warning-subtle-foreground"
          numberOfLines={1}
        >
          {t('settings.provider.detail.staleModelsFound', { count: staleModels.length })}
        </Text>
        <Button
          disabled={isCleaning}
          onPress={() => setIsExpanded((current) => !current)}
          size="xs"
          testID="provider-stale-models-toggle"
          variant="ghost"
        >
          {t(
            isExpanded
              ? 'settings.provider.detail.collapse'
              : 'settings.provider.detail.cleanupAction',
          )}
        </Button>
      </View>

      <DisclosureContent animateOnMount={false}>
        {isExpanded ? (
          <View className="mt-2 gap-2">
            <View className="-mx-3.5">
              {staleModels.map((model) => {
                const isProtected = protectedIds.has(model.id);
                return (
                  <ProviderModelRow
                    key={model.id}
                    model={model}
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
            </View>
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
          </View>
        ) : null}
      </DisclosureContent>
    </View>
  );
}
