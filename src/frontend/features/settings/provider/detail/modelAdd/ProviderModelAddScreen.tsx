import { ContentState } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import {
  readProviderSetupReturnTo,
  type ProviderSetupRouteParamsInput,
} from '@/frontend/appShell/navigation';
import { ModelRegistryGate } from '@/frontend/components/ModelRegistry';

import { useProviderDetailSettings } from '../hooks/useProviderDetailSettings';
import { ProviderModelManualForm } from './components/ProviderModelManualForm';
import { ProviderModelSyncTask } from './components/ProviderModelSyncTask';

export default function ProviderModelAddScreen() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return (
    <ModelRegistryGate
      header={<ProviderModelAddHeader task={mode === 'sync' ? 'sync' : 'manual'} />}
    >
      <ProviderModelAddScreenContent />
    </ModelRegistryGate>
  );
}

function ProviderModelAddHeader({ task }: { task: 'manual' | 'sync' }) {
  const { t } = useTranslation();
  return (
    <RouteHeader
      title={t(
        task === 'sync'
          ? 'settings.provider.models.syncTitle'
          : 'settings.provider.models.addTitle',
      )}
    />
  );
}

function ProviderModelAddScreenContent() {
  const {
    mode,
    enableProvider,
    providerId,
    returnTo: rawReturnTo,
  } = useLocalSearchParams<
    ProviderSetupRouteParamsInput & {
      mode?: string;
      enableProvider?: string;
      providerId?: string;
    }
  >();
  const { t } = useTranslation();
  const { models, modelsQuery, provider, providerQuery } = useProviderDetailSettings(
    providerId ?? '',
  );
  const returnTo = readProviderSetupReturnTo(rawReturnTo);
  const task = mode === 'sync' ? 'sync' : 'manual';

  if (!providerId || providerQuery.isError) {
    return <Redirect href="/settings/provider" />;
  }

  // Mount the selected task only once the provider is loaded: the manual form
  // shape and synchronized-model metadata both depend on the provider contract.
  if (!provider) {
    return (
      <>
        <ProviderModelAddHeader task={task} />
        <StateRegion placement="fill" spacing="sheet">
          <ContentState.Loading title={t('settings.provider.loading')} />
        </StateRegion>
      </>
    );
  }

  const taskProps = { provider, returnTo, shouldEnableProvider: enableProvider === 'true' };
  return task === 'sync' ? (
    <ProviderModelSyncTask
      key={provider.id}
      {...taskProps}
      hasConfiguredModels={models.length > 0}
      isConfiguredModelsLoading={modelsQuery.isPending}
    />
  ) : (
    <ProviderModelManualForm key={provider.id} {...taskProps} />
  );
}
