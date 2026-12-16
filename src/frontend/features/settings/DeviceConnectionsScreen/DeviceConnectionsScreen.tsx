import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import NetworkIcon from '@cherrystudio/app-icons/icons/network';
import { ContentState } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import type { HeaderToolbarAction } from '@/frontend/appShell/header';
import { useOptionalNavigationShell } from '@/frontend/appShell/navigationShell/state';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { SettingsServiceRow } from '../components/SettingsServiceRow';
import { describeCapabilities } from '../describeCapabilities';

export function DeviceConnectionsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const shell = useOptionalNavigationShell();
  const baseRoute =
    shell?.activeDestination === 'devices' ? '/devices' : '/settings/device-connections';
  const { connections, error, isLoading, refetch } = useDesktopConnections();
  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('settings.deviceConnections.scan.action'),
        icon: CameraIcon,
        key: 'scan-device',
        nativeIcon: require('@/assets/header-toolbar/camera.png'),
        onPress: () => router.push(`${baseRoute}/scan`),
        type: 'icon',
      },
    ],
    [baseRoute, router, t],
  );

  return (
    <SettingsScrollPage
      contentClassName="gap-6"
      headerProps={{ rightActions, title: t('settings.deviceConnections.title') }}
    >
      {isLoading ? (
        <View className="py-16">
          <ContentState.Loading title={t('settings.deviceConnections.loading')} />
        </View>
      ) : error ? (
        <View className="py-16">
          <ContentState.Error
            description={t('settings.deviceConnections.loadFailedDescription')}
            primaryAction={{
              children: t('settings.deviceConnections.retry'),
              onPress: () => void refetch(),
            }}
            title={t('settings.deviceConnections.loadFailed')}
          />
        </View>
      ) : connections.length === 0 ? (
        <View className="py-16">
          <ContentState.Empty
            description={t('settings.deviceConnections.emptyDescription')}
            icon={
              <ContentState.Icon>
                <NetworkIcon className="size-7 text-foreground" />
              </ContentState.Icon>
            }
            primaryAction={{
              children: t('settings.deviceConnections.scan.action'),
              onPress: () => router.push(`${baseRoute}/scan`),
            }}
            title={t('settings.deviceConnections.empty')}
          />
        </View>
      ) : (
        <View className="overflow-hidden rounded-2xl bg-card" style={styles.card}>
          {connections.map((connection, index) => (
            <SettingsServiceRow
              id={connection.id}
              key={connection.id}
              name={connection.name}
              showSeparator={index > 0}
              statusLabel={t(`settings.deviceConnections.status.${connection.status}`)}
              statusTone={connection.status === 'paired' ? 'success' : 'danger'}
              subtitle={describeCapabilities(connection.capabilities, t)}
              onPress={() =>
                router.push({
                  params: { connectionId: connection.id },
                  pathname: `${baseRoute}/[connectionId]`,
                })
              }
            />
          ))}
        </View>
      )}
    </SettingsScrollPage>
  );
}

const styles = StyleSheet.create({
  card: {
    borderCurve: 'continuous',
  },
});
