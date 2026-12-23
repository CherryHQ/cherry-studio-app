import { FirstUse, type FirstUseProps } from '@cherrystudio/ui/components';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { useStartupCoverVisible } from '@/frontend/appShell/startup';
import { useI18n } from '@/frontend/i18n';

type OnboardingPageProps = Omit<FirstUseProps, 'back' | 'brandName' | 'startupCoverVisible'> & {
  onBack?: () => void;
};

export function OnboardingPage({ onBack, ...props }: OnboardingPageProps) {
  const { t } = useI18n();
  const startupCoverVisible = useStartupCoverVisible();
  useFocusedBackPress(onBack ?? (() => {}), Boolean(onBack));
  return (
    <FirstUse
      {...props}
      brandName="Cherry Studio"
      startupCoverVisible={startupCoverVisible}
      back={
        onBack ? { label: t('common.back'), onPress: onBack, testID: 'onboarding-back' } : undefined
      }
    />
  );
}
