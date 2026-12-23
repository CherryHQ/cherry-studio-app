import { Button, ContentState, Typography, Verification } from '@cherrystudio/ui/components';
import { ContentStack, Inline, StateRegion } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { usePendingDesktopInvitation } from '@/frontend/appShell/devicePairing';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { PairingSteps } from '@/frontend/components/DesktopPairing';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { desktopConnectionErrorMessage } from '../desktopConnectionError';
import { useDesktopPairing } from './useDesktopPairing';
import { usePairingNavigation } from './usePairingNavigation';

export function DeviceConnectionPairingScreen() {
  const input = usePendingDesktopInvitation();
  const { connection, error, progress, repairConnectionId } = useDesktopPairing(input);
  const { t } = useTranslation();
  const router = useRouter();
  const current = progress.at(-1);

  const { baseRoute, cancel } = usePairingNavigation({
    connectionId: repairConnectionId,
    isMissingConnection: Boolean(input?.connectionId && !repairConnectionId),
  });

  const scanAgain = () =>
    router.replace(
      destinations.scan(repairConnectionId ? { connectionId: repairConnectionId } : {}, baseRoute),
    );

  const finish = () => {
    if (!connection) return;
    router.dismissTo(destinations.device({ connectionId: connection.id }, baseRoute));
  };

  return (
    <SettingsScrollPage
      gap="page"
      headerProps={{ onBack: cancel, title: t('settings.deviceConnections.pairing.title') }}
    >
      {!input ? (
        <StateRegion spacing="page">
          <ContentState.Empty
            title={t('settings.deviceConnections.pairing.scanAgain')}
            primaryAction={{
              children: t('settings.deviceConnections.scan.action'),
              onPress: scanAgain,
            }}
          />
        </StateRegion>
      ) : (
        <>
          <ContentStack gap="compact">
            <Typography.SectionTitle numberOfLines={2}>{input.name}</Typography.SectionTitle>
            <Typography.Body accessibilityLiveRegion="polite" tone="muted">
              {connection
                ? t('settings.deviceConnections.pairing.complete')
                : error
                  ? t('settings.deviceConnections.pairing.failed')
                  : current?.stage === 'waiting'
                    ? t('settings.deviceConnections.scan.approveOnDesktop')
                    : t('settings.deviceConnections.pairing.inProgress')}
            </Typography.Body>
          </ContentStack>
          {current?.stage === 'waiting' && !error && (
            <Verification.Code
              value={current.claim.verificationCode}
              label={t('settings.deviceConnections.scan.verificationCode')}
            />
          )}
          <PairingSteps
            progress={progress}
            complete={Boolean(connection)}
            failed={Boolean(error)}
            detailed
          />
          {error ? (
            <ContentState.Error
              title={t('settings.deviceConnections.pairing.failed')}
              description={desktopConnectionErrorMessage(error, t)}
              primaryAction={{
                children: t('settings.deviceConnections.pairing.scanAgain'),
                onPress: scanAgain,
              }}
            />
          ) : (
            <Inline gap="item" justify="center" wrap>
              {connection ? (
                <Button onPress={finish} size="sm">
                  {t('common.done')}
                </Button>
              ) : (
                <Button onPress={cancel} size="sm" variant="secondary">
                  {t('common.cancel')}
                </Button>
              )}
            </Inline>
          )}
        </>
      )}
    </SettingsScrollPage>
  );
}
