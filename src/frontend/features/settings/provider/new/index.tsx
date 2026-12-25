import { ContentState, PageAction } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { parseProviderRoute } from '@/frontend/appShell/navigation/providerSetupRoute';
import {
  ProviderConfiguration,
  useNewProviderConfiguration,
  useSavedProviderConfiguration,
} from '@/frontend/components/ProviderConfiguration';
import { useProviderEditGuard } from '@/frontend/components/ProviderConfiguration/editing';
import { useI18n } from '@/frontend/i18n';
import type { ProviderConfigurationIssue } from '@/shared/contracts/providers';

import { useProviderSetup, type ProviderSetupIntent } from '../hooks/useProviderSetup';

/** Regular settings presentation over the shared provider configuration. */
export function ProviderCreationScreen() {
  const {
    providerId,
    providerName,
    intent,
    issue,
    returnTo = '/settings/provider',
  } = parseProviderRoute(useLocalSearchParams());

  return providerId ? (
    <SavedProviderSetupScreen
      intent={intent}
      issue={issue}
      providerId={providerId}
      providerName={providerName}
      returnTo={returnTo}
    />
  ) : (
    <NewProviderScreen returnTo={returnTo} />
  );
}

function NewProviderScreen({ returnTo }: { returnTo: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const configuration = useNewProviderConfiguration();
  const create = configuration.create;
  const { allowNavigation, requestClose } = useProviderEditGuard({
    hasUnsavedChanges: configuration.isDirty,
    isSaving: configuration.isCreating,
  });
  const handleContinue = useCallback(() => {
    void create().then((created) => {
      if (!created) return;
      allowNavigation();
      router.replace(
        destinations.provider.addModels({
          enableProvider: true,
          mode: 'sync',
          providerId: created.providerId,
          providerName: created.providerName,
          returnTo,
        }),
      );
    });
  }, [allowNavigation, create, returnTo, router]);

  return (
    <>
      <RouteHeader onBack={requestClose} title={t('settings.provider.add.title')} />
      <ProviderConfiguration
        bottomAction={
          <PageAction
            disabled={!configuration.canContinue || configuration.isCreating}
            hint={configuration.continueHint}
            label={t('settings.provider.config.continue')}
            loading={configuration.isCreating}
            onPress={handleContinue}
            testID="provider-continue"
          />
        }
        testID="provider-configuration"
        value={configuration.value}
      />
    </>
  );
}

function SavedProviderSetupScreen({
  intent,
  issue,
  providerId,
  providerName,
  returnTo,
}: {
  intent: ProviderSetupIntent;
  issue?: ProviderConfigurationIssue;
  providerId: string;
  providerName?: string;
  returnTo: string;
}) {
  const { t } = useI18n();
  const { isPreparing, openSetup } = useProviderSetup();
  const configuration = useSavedProviderConfiguration(providerId);
  const displayedProviderName = configuration.provider?.name ?? providerName ?? '';
  const isBusy = isPreparing || (configuration.value?.isBusy ?? false);
  const handleContinue = useCallback(() => {
    void openSetup(providerId, returnTo, intent, true);
  }, [intent, openSetup, providerId, returnTo]);

  return (
    <>
      <RouteHeader title={t('settings.provider.setup.title', { name: displayedProviderName })} />
      {configuration.isError ? (
        <StateRegion placement="fill" spacing="sheet">
          <ContentState.Error
            primaryAction={{ children: t('common.retry'), onPress: configuration.retry }}
            title={t('settings.provider.setup.loadFailed')}
          />
        </StateRegion>
      ) : (
        <ProviderConfiguration
          bottomAction={
            <PageAction
              disabled={!configuration.canContinue || isBusy}
              // A setup issue explains why the user landed here until they fix it.
              hint={
                configuration.continueHint ??
                (issue ? t(`settings.provider.setup.issues.${issue}`) : undefined)
              }
              label={t('settings.provider.config.continue')}
              loading={isPreparing}
              onPress={handleContinue}
              testID="provider-continue"
            />
          }
          testID="provider-configuration"
          value={configuration.value}
        />
      )}
    </>
  );
}
