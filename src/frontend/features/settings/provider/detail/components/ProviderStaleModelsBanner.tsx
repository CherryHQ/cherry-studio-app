import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Button, DisclosureContent, Glyph, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { Model, UniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import { ProviderModelRow } from '../../models/components/ProviderModelRow';
import { useProtectedProviderModelIds } from '../../models/hooks/useProtectedProviderModelIds';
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
  const [isExpanded, setIsExpanded] = useState(false);
  const protectedIds = useProtectedProviderModelIds();
  const removableIds = useMemo(
    () => getRemovableModelIds(staleModels, protectedIds),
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
      <Inline gap="compact">
        <Glyph icon={TriangleAlertIcon} tone="warningContrast" fixed />
        <Typography.Compact
          emphasis="medium"
          fit="remaining"
          tone="warningContrast"
          numberOfLines={1}
        >
          {t('settings.provider.detail.staleModelsFound', { count: staleModels.length })}
        </Typography.Compact>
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
      </Inline>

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
