import { FirstUse } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';

import { useI18n } from '@/frontend/i18n';

import { OnboardingPage } from '../components/OnboardingPage';
import { useOnboardingProgress } from '../setup/useOnboardingProgress';

/** The first-use frame; the route supplies the existing provider catalog. */
export function OnboardingProviderScreen({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const router = useRouter();
  const progress = useOnboardingProgress();
  return (
    <OnboardingPage
      footer={
        <FirstUse.Button
          loading={progress.isSaving}
          onPress={() => void progress.skip()}
          testID="onboarding-provider-skip"
          variant="text"
        >
          {t('onboarding.skip')}
        </FirstUse.Button>
      }
      onBack={progress.isSaving ? undefined : () => router.replace('/onboarding')}
      step={{ current: 1, total: 3, label: t('onboarding.step', { current: 1 }) }}
      title={t('onboarding.provider.title')}
      variant="content"
    >
      {children}
    </OnboardingPage>
  );
}

export { OnboardingConnectionScreen } from './connection';
