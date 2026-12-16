import { Typography, FirstUse } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';

import { OnboardingPage } from '../components/OnboardingPage';

/** Keep only first-use framing; the route mounts the original provider configuration body. */
export function OnboardingConnectionScreen({
  canContinue,
  children,
  continueHint,
  isError,
  isSaving,
  onBack,
  onContinue,
  retry,
  value,
}: {
  canContinue: boolean;
  children: ReactNode;
  continueHint?: string;
  isError?: boolean;
  isSaving: boolean;
  onBack?: () => void;
  onContinue: () => void;
  retry?: () => void;
  value?: ProviderConfigurationValue;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const back = onBack ?? (() => router.replace('/onboarding/provider'));
  return (
    <OnboardingPage
      description={t('onboarding.connection.description')}
      footer={
        <>
          {continueHint ? (
            <Typography.Caption align="center">{continueHint}</Typography.Caption>
          ) : null}
          <FirstUse.Button
            disabled={!canContinue || Boolean(value?.isBusy)}
            loading={isSaving}
            onPress={onContinue}
            testID="provider-continue"
          >
            {t('onboarding.continue')}
          </FirstUse.Button>
        </>
      }
      onBack={isSaving ? undefined : back}
      step={{ current: 2, total: 3, label: t('onboarding.step', { current: 2 }) }}
      testID="onboarding-connection"
      title={
        value?.name
          ? t('settings.provider.setup.title', { name: value.name })
          : t('settings.provider.add.title')
      }
      variant="content"
    >
      {isError ? (
        <FirstUse.Group compact>
          <FirstUse.Message>{t('settings.provider.setup.loadFailed')}</FirstUse.Message>
          <FirstUse.Button onPress={retry ?? back}>
            {t(retry ? 'common.retry' : 'common.back')}
          </FirstUse.Button>
        </FirstUse.Group>
      ) : (
        children
      )}
    </OnboardingPage>
  );
}
