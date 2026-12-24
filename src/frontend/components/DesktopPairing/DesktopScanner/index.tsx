import { ContentState, FirstUse, Verification } from '@cherrystudio/ui/components';
import { CameraView } from 'expo-camera';

import { useI18n } from '@/frontend/i18n';
import {
  canRequestDevicePermission,
  type DevicePermissionStatus,
} from '@/shared/contracts/permissions';

type DesktopScannerProps = {
  variant?: 'setup' | 'standard';
  camera?: DevicePermissionStatus;
  ready: boolean;
  isPreparing: boolean;
  scanInvalid: boolean;
  guidance?: string;
  onScan: (data: string) => void;
  onRequest: () => void;
  onSettings: () => void;
  onRetry: () => void;
};

export function DesktopScanner({
  variant = 'standard',
  camera,
  ready,
  isPreparing,
  scanInvalid,
  guidance,
  onScan,
  onRequest,
  onSettings,
  onRetry,
}: DesktopScannerProps) {
  const { t } = useI18n();
  if (!isPreparing && !scanInvalid && camera?.state === 'granted') {
    return (
      <Verification.Scanner
        variant={variant}
        guidance={guidance}
        renderPreview={(props) => (
          <CameraView
            {...props}
            active={ready}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={ready ? ({ data }) => onScan(data) : undefined}
          />
        )}
      />
    );
  }
  const canRequest = canRequestDevicePermission(camera) || camera?.state === 'error';
  const permissionAction = canRequest
    ? { children: t('settings.permissions.action.request'), onPress: onRequest }
    : { children: t('settings.permissions.openSystemSettings'), onPress: onSettings };
  const retry = { children: t('common.retry'), onPress: onRetry };
  const loading = t('settings.deviceConnections.scan.loadingCamera');
  const invalid = t('settings.deviceConnections.scan.invalidQr');
  const description = t('settings.deviceConnections.scan.permissionDescription');

  if (variant === 'setup') {
    return (
      <Verification.Scanner variant="setup">
        {isPreparing ? (
          <FirstUse.Message loading>{loading}</FirstUse.Message>
        ) : (
          <>
            <FirstUse.Message>{scanInvalid ? invalid : description}</FirstUse.Message>
            <FirstUse.Button {...(scanInvalid ? retry : permissionAction)} />
          </>
        )}
      </Verification.Scanner>
    );
  }
  return (
    <Verification.Scanner guidance={guidance}>
      {isPreparing ? (
        <ContentState.Loading title={loading} />
      ) : scanInvalid ? (
        <ContentState.Error primaryAction={retry} title={invalid} />
      ) : (
        <ContentState.Empty
          title={t('settings.deviceConnections.scan.permissionTitle')}
          description={description}
          primaryAction={canRequest || camera?.state === 'denied' ? permissionAction : undefined}
        />
      )}
    </Verification.Scanner>
  );
}
