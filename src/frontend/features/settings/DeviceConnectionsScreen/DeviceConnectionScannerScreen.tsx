import { Button, useToast } from '@cherrystudio/ui/components';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useDesktopPairingInput } from '@/frontend/appShell/devicePairing';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { DesktopScanner } from '@/frontend/components/DesktopPairing';
import { useBackendModule } from '@/frontend/data';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { usePairingInvitationInput } from './usePairingInvitationInput';
import { usePairingNavigation } from './usePairingNavigation';
import { useScannerPermissions } from './useScannerPermissions';

export function DeviceConnectionScannerScreen() {
  const params = useLocalSearchParams<{ connectionId?: string | string[] }>();
  const connectionId = getSingleRouteParam(params.connectionId);
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const permissions = useBackendModule('permissions');
  const { camera, isPreparing, isActive, canSubmit, prepare } = useScannerPermissions();

  const { setInput } = useDesktopPairingInput();
  const { baseRoute, cancel } = usePairingNavigation({ connectionId });
  const { submitted, scanInvalid, scan, paste, retryScan } = usePairingInvitationInput({
    canSubmit,
    onInvitation: (invitation) => {
      setInput({
        ...invitation,
        capabilities: ['configuration', 'agent'],
        ...(connectionId ? { connectionId } : {}),
      });
      router.replace(destinations.pair(baseRoute));
    },
    onInvalidPaste: () =>
      toast.show({
        label: t('settings.deviceConnections.scan.invalidInvitation'),
        variant: 'danger',
      }),
  });
  const isReady = isActive && !isPreparing;

  const openSystemSettings = () => {
    void permissions.openSystemSettings().catch(() => {
      toast.show({ label: t('settings.permissions.actionFailed'), variant: 'danger' });
    });
  };

  return (
    <SettingsScrollPage
      gap="panel"
      headerProps={{
        onBack: cancel,
        title: t(
          connectionId
            ? 'settings.deviceConnections.location.scan'
            : 'settings.deviceConnections.scan.title',
        ),
      }}
    >
      <DesktopScanner
        camera={camera}
        ready={isReady && !submitted}
        isPreparing={isPreparing}
        scanInvalid={scanInvalid}
        onScan={scan}
        onRetry={retryScan}
        onRequest={() => void prepare(true)}
        onSettings={openSystemSettings}
        guidance={t(
          connectionId
            ? 'settings.deviceConnections.location.scanHelp'
            : 'settings.deviceConnections.scan.guidance',
        )}
      />
      <Button
        disabled={!isReady || submitted}
        onPress={() => void paste()}
        testID="desktop-pairing-paste"
        variant="secondary"
      >
        {t('settings.deviceConnections.scan.pasteInvitation')}
      </Button>
    </SettingsScrollPage>
  );
}
