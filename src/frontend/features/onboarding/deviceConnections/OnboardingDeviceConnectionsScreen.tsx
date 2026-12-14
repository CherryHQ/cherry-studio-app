import { FirstUse } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { Redirect, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';

import { OnboardingPage } from '../components/OnboardingPage';

export function OnboardingDeviceConnectionsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { connections, error, isLoading, refetch } = useDesktopConnections();
  if (!isLoading && !error && connections.length === 0)
    return <Redirect href="/onboarding/device-connections/scan" />;
  return (
    <OnboardingPage
      description={t('onboarding.device.description')}
      footer={
        <FirstUse.Button
          onPress={() => router.replace('/onboarding/device-connections/scan')}
          testID="onboarding-device-scan"
        >
          {t('onboarding.device.scan')}
        </FirstUse.Button>
      }
      onBack={() => router.replace('/onboarding')}
      step={{ current: 1, total: 3, label: t('onboarding.step', { current: 1 }) }}
      title={t('onboarding.device.heading')}
    >
      {isLoading ? (
        <FirstUse.Message loading>{t('settings.deviceConnections.loading')}</FirstUse.Message>
      ) : error ? (
        <ContentStack gap="item">
          <FirstUse.Message>{t('settings.deviceConnections.loadFailed')}</FirstUse.Message>
          <FirstUse.Button onPress={() => void refetch()}>{t('common.retry')}</FirstUse.Button>
        </ContentStack>
      ) : (
        <ContentStack gap="item">
          {connections.map((connection) => {
            const canSync =
              connection.status === 'paired' && connection.capabilities.includes('configuration');
            return (
              <FirstUse.Option
                description={t(
                  canSync
                    ? 'onboarding.device.continueSync'
                    : connection.status === 'needs-repair'
                      ? 'settings.deviceConnections.status.needs-repair'
                      : 'settings.provider.desktopSync.deviceUnavailable',
                )}
                disabled={connection.status === 'paired' && !canSync}
                key={connection.id}
                onPress={() =>
                  router.replace({
                    pathname: canSync
                      ? '/onboarding/provider-sync'
                      : '/onboarding/device-connections/scan',
                    params: { connectionId: connection.id },
                  })
                }
                title={connection.name}
              />
            );
          })}
        </ContentStack>
      )}
    </OnboardingPage>
  );
}
