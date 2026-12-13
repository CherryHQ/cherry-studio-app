import { ContentStack } from '@cherrystudio/ui/layout';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccount } from '@/frontend/appShell/account';
import { useQuery } from '@/frontend/data';
import { capabilityPolicy } from '@/shared/data/managedPolicy';

import {
  OnboardingButton,
  OnboardingMessage,
  OnboardingOption,
  OnboardingPage,
} from '../components/OnboardingPage';
import { getOnboardingDestination } from './onboardingDestination';
import type { OnboardingProgress } from './useOnboardingProgress';

export function ModelSourceOnboardingStep({ progress }: { progress: OnboardingProgress }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { state: account } = useAccount();
  const organizationManaged = !capabilityPolicy('providerOnboarding').canEdit('providerOnboarding');
  const models = useQuery('/models', {
    enabled: account.hasPrompted && !account.isSignedIn && !organizationManaged,
    query: { enabled: true, isSystemSupported: true },
    retry: false,
  });
  const destination = getOnboardingDestination({
    account,
    organizationManaged,
    models: {
      hasModels: (models.data?.length ?? 0) > 0,
      isLoading: models.isPending || models.isRefreshing,
      isError: models.isError,
    },
  });
  const { advance, isSaving, saveFailed } = progress;
  const finish = useCallback(async () => {
    if (destination === 'permissions' || destination === 'completed') await advance(destination);
  }, [advance, destination]);
  useFocusEffect(
    useCallback(() => {
      if (
        (destination === 'completed' || destination === 'permissions') &&
        !isSaving &&
        !saveFailed
      )
        void finish();
    }, [destination, finish, isSaving, saveFailed]),
  );
  if (!progress.isSaving && destination === 'model') return <Redirect href="/onboarding/model" />;
  const waiting =
    destination === 'loading' || destination === 'completed' || destination === 'permissions';
  const failed = destination === 'retry' || progress.saveFailed;

  return (
    <OnboardingPage
      description={t('onboarding.welcome.description')}
      footer={
        <>
          {failed ? (
            <OnboardingButton
              disabled={progress.isSaving}
              onPress={() => {
                if (waiting) {
                  void finish();
                  return;
                }
                void models.refetch();
              }}
            >
              {t('common.retry')}
            </OnboardingButton>
          ) : null}
          {destination !== 'permissions' && destination !== 'completed' ? (
            <OnboardingButton
              loading={progress.isSaving}
              onPress={() => void progress.skip()}
              testID="onboarding-model-source-skip"
              variant="text"
            >
              {t('onboarding.skip')}
            </OnboardingButton>
          ) : null}
        </>
      }
      testID="onboarding-model-source"
      title={t('onboarding.source.title')}
    >
      {waiting && !failed ? (
        <OnboardingMessage loading>{t('onboarding.loading')}</OnboardingMessage>
      ) : failed ? (
        <OnboardingMessage>{t('settings.provider.models.management.loadFailed')}</OnboardingMessage>
      ) : (
        <ContentStack gap="group">
          <OnboardingOption
            description={t('onboarding.source.providerDescription')}
            disabled={progress.isSaving}
            onPress={() => router.replace('/onboarding/provider')}
            testID="onboarding-connect"
            title={t('onboarding.welcome.connect')}
          />
          <OnboardingOption
            description={t('onboarding.source.desktopDescription')}
            disabled={progress.isSaving}
            onPress={() => router.replace('/onboarding/device-connections')}
            testID="onboarding-desktop-sync"
            title={t('onboarding.welcome.desktopSync')}
          />
        </ContentStack>
      )}
    </OnboardingPage>
  );
}
