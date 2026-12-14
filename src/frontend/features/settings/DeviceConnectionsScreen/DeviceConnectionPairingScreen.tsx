import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { Button, ContentState, Typography, Glyph } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { usePendingDesktopInvitation } from '@/frontend/appShell/devicePairing';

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
    router.replace({
      pathname: `${baseRoute}/scan`,
      params: repairConnectionId ? { connectionId: repairConnectionId } : {},
    });

  const finish = () => {
    if (!connection) return;
    router.dismissTo({
      pathname: `${baseRoute}/[connectionId]`,
      params: { connectionId: connection.id },
    });
  };

  return (
    <SettingsScrollPage
      fill
      gap="page"
      headerProps={{ onBack: cancel, title: t('settings.deviceConnections.pairing.title') }}
    >
      {!input ? (
        <ContentState.Empty
          title={t('settings.deviceConnections.pairing.scanAgain')}
          primaryAction={{
            children: t('settings.deviceConnections.scan.action'),
            onPress: scanAgain,
          }}
        />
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
            <View className="items-center gap-2 rounded-2xl bg-card p-6">
              <Typography.Description>
                {t('settings.deviceConnections.scan.verificationCode')}
              </Typography.Description>
              <Text
                accessibilityLabel={`${t('settings.deviceConnections.scan.verificationCode')}: ${current.claim.verificationCode.split('').join(' ')}`}
                className="font-mono text-3xl text-foreground"
                selectable
              >
                {current.claim.verificationCode}
              </Text>
            </View>
          )}
          <ContentStack gap="group">
            <Typography.Description accessibilityRole="header" emphasis="medium">
              {t('settings.deviceConnections.pairing.progress')}
            </Typography.Description>
            {progress.map((event, index) => {
              const isComplete = Boolean(connection) || index < progress.length - 1;
              const hasFailed = Boolean(error) && !isComplete;
              return (
                <Inline align="start" gap="item" key={event.stage}>
                  {isComplete ? (
                    <Glyph accessible={false} icon={CheckIcon} size="control" fixed />
                  ) : hasFailed ? (
                    <Glyph
                      accessible={false}
                      icon={CircleAlertIcon}
                      size="control"
                      tone="destructive"
                      fixed
                    />
                  ) : (
                    <Text
                      accessible={false}
                      className="w-5 shrink-0 text-center text-sm text-muted-foreground"
                    >
                      {index + 1}
                    </Text>
                  )}
                  <ContentStack gap="tight" size="remaining">
                    <Typography.Body>
                      {t(`settings.deviceConnections.pairing.step.${event.stage}`)}
                    </Typography.Body>
                    <Typography.Description>
                      {isComplete
                        ? t('common.done')
                        : hasFailed
                          ? t('settings.deviceConnections.pairing.failed')
                          : t('settings.deviceConnections.pairing.inProgress')}
                    </Typography.Description>
                  </ContentStack>
                </Inline>
              );
            })}
          </ContentStack>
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
