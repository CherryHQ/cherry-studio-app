import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import NetworkIcon from '@cherrystudio/app-icons/icons/network';
import { ContentState, Section, Badge, Typography } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { HeaderToolbarAction } from '@/frontend/appShell/header';
import { useOptionalNavigationShell } from '@/frontend/appShell/navigationShell/state';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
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
      fill
      gap="section"
      headerProps={{ rightActions, title: t('settings.deviceConnections.title') }}
    >
      {isLoading ? (
        <ContentState.Loading layout="page" title={t('settings.deviceConnections.loading')} />
      ) : error ? (
        <ContentState.Error
          layout="page"
          description={t('settings.deviceConnections.loadFailedDescription')}
          primaryAction={{
            children: t('settings.deviceConnections.retry'),
            onPress: () => void refetch(),
          }}
          title={t('settings.deviceConnections.loadFailed')}
        />
      ) : connections.length === 0 ? (
        <ContentState.Empty
          layout="page"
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
                    <Badge.Status label={status} variant="outline" />
                  ) : (
                    <Typography.Caption fit="fixed" numberOfLines={1} tone="error">
                      {status}
                    </Typography.Caption>
                  )
                }
                onPress={() =>
                  router.push({
                    params: { connectionId: connection.id },
                    pathname: `${baseRoute}/[connectionId]`,
                  })
                }
              />
            );
          })}
        </Section>
      )}
    </SettingsScrollPage>
  );
}
