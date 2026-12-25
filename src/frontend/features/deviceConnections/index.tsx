import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import NetworkIcon from '@cherrystudio/app-icons/icons/network';
import { ContentState, Section, Badge, Typography, Glyph } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';

import { describeCapabilities } from '@/frontend/appShell/devicePairing';
import type { HeaderToolbarAction } from '@/frontend/appShell/header';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import {
  useOptionalNavigationShell,
  useRootNavigationDockClearance,
} from '@/frontend/appShell/navigationShell/state';
import { SettingsScrollPage } from '@/frontend/components/SettingsScrollPage';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';
import { useI18n } from '@/frontend/i18n';

export function DeviceConnectionsScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const shell = useOptionalNavigationShell();
  const isDevicesTab = shell?.activeDestination === 'devices';
  const baseRoute = isDevicesTab ? '/devices' : '/settings/device-connections';
  const dockClearance = useRootNavigationDockClearance();
  const { connections, error, isLoading, refetch } = useDesktopConnections();
  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('settings.deviceConnections.scan.action'),
        icon: CameraIcon,
        key: 'scan-device',
        nativeIcon: require('@/assets/header-toolbar/camera.png'),
        onPress: () => router.push(destinations.scan({}, baseRoute)),
        type: 'icon',
      },
    ],
    [baseRoute, router, t],
  );

  return (
    <SettingsScrollPage
      bottomClearance={isDevicesTab ? dockClearance : 0}
      gap="section"
      headerProps={{ rightActions, title: t('settings.deviceConnections.title') }}
    >
      {isLoading ? (
        <StateRegion spacing="page">
          <ContentState.Loading title={t('settings.deviceConnections.loading')} />
        </StateRegion>
      ) : error ? (
        <StateRegion spacing="page">
          <ContentState.Error
            description={t('settings.deviceConnections.loadFailedDescription')}
            primaryAction={{
              children: t('settings.deviceConnections.retry'),
              onPress: () => void refetch(),
            }}
            title={t('settings.deviceConnections.loadFailed')}
          />
        </StateRegion>
      ) : connections.length === 0 ? (
        <StateRegion spacing="page">
          <ContentState.Empty
            description={t('settings.deviceConnections.emptyDescription')}
            icon={
              <ContentState.Icon>
                <Glyph icon={NetworkIcon} size="preview" />
              </ContentState.Icon>
            }
            primaryAction={{
              children: t('settings.deviceConnections.scan.action'),
              onPress: () => router.push(destinations.scan({}, baseRoute)),
            }}
            title={t('settings.deviceConnections.empty')}
          />
        </StateRegion>
      ) : (
        <Section>
          {connections.map((connection) => {
            const status = t(`settings.deviceConnections.status.${connection.status}`);
            const description = describeCapabilities(connection.capabilities, t);
            return (
              <Section.IdentityItem
                key={connection.id}
                label={connection.name}
                description={description}
                accessibilityLabel={[connection.name, status, description]
                  .filter(Boolean)
                  .join(', ')}
                showChevron
                trailing={
                  connection.status === 'paired' ? (
                    <Badge.Status label={status} />
                  ) : (
                    <Typography.Caption fit="fixed" numberOfLines={1} tone="error">
                      {status}
                    </Typography.Caption>
                  )
                }
                onPress={() =>
                  router.push(destinations.device({ connectionId: connection.id }, baseRoute))
                }
              />
            );
          })}
        </Section>
      )}
    </SettingsScrollPage>
  );
}
