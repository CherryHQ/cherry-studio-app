import { ContentState } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { ModelRegistryGate } from '@/frontend/components/ModelRegistry';
import { useQuery } from '@/frontend/data';
import {
  isUniqueModelId,
  parseUniqueModelId,
  type Model,
  type UniqueModelId,
} from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

export function ProviderModelPage({
  children,
  title,
}: {
  children: (model: Model, provider: Provider) => ReactNode;
  /** The route title, kept by the header of every loading and failure state. */
  title: string;
}) {
  const { modelId, providerId } = useLocalSearchParams<{ modelId?: string; providerId?: string }>();
  const { t } = useTranslation();
  if (
    !providerId ||
    !modelId ||
    !isUniqueModelId(modelId) ||
    parseUniqueModelId(modelId).providerId !== providerId
  ) {
    return (
      <>
        <RouteHeader title={title} />
        <StateRegion spacing="sheet">
          <ContentState.Error title={t('settings.provider.models.management.loadFailed')} />
        </StateRegion>
      </>
    );
  }
  return (
    <ModelRegistryGate header={<RouteHeader title={title} />}>
      <LoadedProviderModel modelId={modelId} providerId={providerId} title={title}>
        {children}
      </LoadedProviderModel>
    </ModelRegistryGate>
  );
}

function LoadedProviderModel({
  modelId,
  providerId,
  children,
  title,
}: {
  modelId: UniqueModelId;
  providerId: string;
  children: (model: Model, provider: Provider) => ReactNode;
  title: string;
}) {
  const { t } = useTranslation();
  const modelQuery = useQuery('/models/:uniqueModelId*', {
    params: { uniqueModelId: modelId },
    retry: false,
  });
  const providerQuery = useQuery('/providers/:id', { params: { id: providerId }, retry: false });
  // A failed background refresh must not unmount the editor and discard its draft.
  // Only the initial load owns whether the page content can be mounted.
  if (!modelQuery.data || !providerQuery.data) {
    return (
      <>
        <RouteHeader title={title} />
        <StateRegion spacing="sheet">
          {modelQuery.isError || providerQuery.isError ? (
            <ContentState.Error
              title={t('settings.provider.models.management.loadFailed')}
              primaryAction={{
                children: t('common.retry'),
                onPress: () => {
                  void modelQuery.refetch();
                  void providerQuery.refetch();
                },
              }}
            />
          ) : (
            <ContentState.Loading title={t('settings.provider.models.loading')} />
          )}
        </StateRegion>
      </>
    );
  }
  return children(modelQuery.data, providerQuery.data);
}
