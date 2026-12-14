import { FirstUse, Verification } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { PairingSteps } from '@/frontend/components/DesktopPairing';
import type { DesktopPairingProgress } from '@/shared/contracts';

import { OnboardingPage } from '../components/OnboardingPage';

export function OnboardingPairingScreen({
  complete,
  error,
  name,
  onBack,
  onFinish,
  onScanAgain,
  progress,
}: {
  complete: boolean;
  error?: string;
  name?: string;
  onBack: () => void;
  onFinish: () => void;
  onScanAgain: () => void;
  progress: readonly DesktopPairingProgress[];
}) {
  const { t } = useTranslation();
  const current = progress.at(-1);
  return (
    <OnboardingPage
      description={name}
      footer={
        <FirstUse.Button onPress={complete ? onFinish : error || !name ? onScanAgain : onBack}>
          {t(
            complete
              ? 'onboarding.continue'
              : error || !name
                ? 'settings.deviceConnections.pairing.scanAgain'
                : 'common.cancel',
          )}
        </FirstUse.Button>
      }
      onBack={onBack}
      step={{ current: 1, total: 3, label: t('onboarding.step', { current: 1 }) }}
      testID="onboarding-desktop-pair"
      title={t('settings.deviceConnections.pairing.title')}
    >
      {error ? (
        <FirstUse.Message>{error}</FirstUse.Message>
      ) : complete ? (
        <FirstUse.Message>{t('settings.deviceConnections.pairing.complete')}</FirstUse.Message>
      ) : current?.stage === 'waiting' ? (
        <Verification.Code
          value={current.claim.verificationCode}
          label={t('settings.deviceConnections.scan.verificationCode')}
          instruction={t('settings.deviceConnections.scan.approveOnDesktop')}
        />
      ) : (
        <FirstUse.Message loading>
          {t('settings.deviceConnections.pairing.inProgress')}
        </FirstUse.Message>
      )}
      <PairingSteps progress={progress} complete={complete} />
    </OnboardingPage>
  );
}
