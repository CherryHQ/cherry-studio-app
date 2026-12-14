import { FirstUse } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { DesktopScanner } from '@/frontend/components/DesktopPairing';
import type { DevicePermissionStatus } from '@/shared/contracts';

import { OnboardingPage } from '../components/OnboardingPage';

export function OnboardingScannerScreen({
  camera,
  isActive,
  isPreparing,
  onBack,
  onPaste,
  onRequest,
  onScan,
  onSettings,
  onRetry,
  scanInvalid,
  submitted,
}: {
  camera?: DevicePermissionStatus;
  isActive: boolean;
  isPreparing: boolean;
  onBack: () => void;
  onPaste: () => void;
  onRequest: () => void;
  onScan: (data: string) => void;
  onSettings: () => void;
  onRetry: () => void;
  scanInvalid: boolean;
  submitted: boolean;
}) {
  const { t } = useTranslation();

  const ready = isActive && !isPreparing && !submitted;
  return (
    <OnboardingPage
      description={t('settings.deviceConnections.scan.guidance')}
      footer={
        <FirstUse.Button
          disabled={!ready}
          onPress={onPaste}
          testID="desktop-pairing-paste"
          variant="secondary"
        >
          {t('settings.deviceConnections.scan.pasteInvitation')}
        </FirstUse.Button>
      }
      onBack={onBack}
      step={{ current: 1, total: 3, label: t('onboarding.step', { current: 1 }) }}
      testID="onboarding-desktop-scan"
      title={t('settings.deviceConnections.scan.title')}
    >
      <DesktopScanner
        variant="setup"
        camera={camera}
        ready={ready}
        isPreparing={isPreparing}
        scanInvalid={scanInvalid}
        onScan={onScan}
        onRetry={onRetry}
        onRequest={onRequest}
        onSettings={onSettings}
      />
    </OnboardingPage>
  );
}
