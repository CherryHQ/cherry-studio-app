import { ContentState, Section, useAlert, useToast } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { type ReactNode, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import { RouteHeader } from '@/frontend/appShell/header';
import { remoteChatHref } from '@/frontend/appShell/navigation/chat';
import { useOptionalNavigationShell } from '@/frontend/appShell/navigationShell/state';
import { useCloseCoveredSidebar } from '@/frontend/appShell/sidebar';
import { useUuRemoteAction } from '@/frontend/appShell/uuRemote';
import { queryKeys, useBackendModule, useMutation } from '@/frontend/data';
import {
  useDesktopConnection,
  useDesktopConnectionActions,
} from '@/frontend/hooks/useDesktopConnections';
import { capabilityPolicy } from '@/shared/data/managedPolicy';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { describeCapabilities } from '../describeCapabilities';
import { desktopConnectionErrorMessage } from '../desktopConnectionError';

export function DeviceConnectionDetailScreen() {
  const { connectionId } = useLocalSearchParams<{ connectionId?: string }>();
  const { t } = useTranslation();
  const router = useRouter();
  const shell = useOptionalNavigationShell();
  const closeCoveredSidebar = useCloseCoveredSidebar();
  const baseRoute =
    shell?.activeDestination === 'devices' ? '/devices' : '/settings/device-connections';
  const { alert } = useAlert();
  const { toast } = useToast();
  const { connection, error, isLoading, refetch } = useDesktopConnection(connectionId);
  const { isRemoving, remove } = useDesktopConnectionActions();
  const { isLoading: isRenaming, trigger: rename } = useMutation(
    'PATCH',
    '/desktop-connections/:id',
  );

  const requestRename = useCallback(() => {
    if (!connection || isRenaming || isRemoving) return;
    alert.prompt({
      title: t('settings.deviceConnections.name'),
      confirmLabel: t('common.save'),
      input: {
        accessibilityLabel: t('settings.deviceConnections.name'),
        autoFocus: true,
        initialValue: connection.alias ?? '',
        maxLength: 128,
        placeholder: connection.defaultName,
      },
      onConfirm: (value) => {
        const alias = value.trim() || null;
        if (alias === connection.alias) return;
        void rename({ params: { id: connection.id }, body: { alias } })
          .then(() => {
            toast.show({
              label: t('settings.deviceConnections.rename.success'),
              variant: 'success',
            });
          })
          .catch(() => {
            toast.show({ label: t('settings.deviceConnections.rename.failed'), variant: 'danger' });
          });
      },
    });
  }, [alert, connection, isRenaming, isRemoving, rename, t, toast]);

  const requestRemove = useCallback(() => {
    if (!connectionId || !connection) {
      return;
    }
    alert.confirm({
      confirmLabel: t('common.remove'),
      description: t('settings.deviceConnections.remove.message', { name: connection.name }),
      onConfirm: () => {
        void remove(connectionId)
          .then((removed) => {
            if (removed) router.dismissTo(baseRoute);
          })
          .catch((removeError) => {
            alert.show({ title: desktopConnectionErrorMessage(removeError, t) });
          });
      },
      role: 'destructive',
      title: t('settings.deviceConnections.remove.title'),
    });
  }, [alert, baseRoute, connection, connectionId, remove, router, t]);

  if (isLoading) {
    return (
      <StateScreen title={t('settings.deviceConnections.title')}>
        <ContentState.Loading title={t('settings.deviceConnections.loading')} />
      </StateScreen>
    );
  }
  if (error || !connection) {
    return (
      <StateScreen title={t('settings.deviceConnections.title')}>
        <ContentState.Error
          description={
            error ? desktopConnectionErrorMessage(error, t, { detail: 'summary' }) : undefined
          }
          primaryAction={{
            children: t('settings.deviceConnections.retry'),
            onPress: () => void refetch(),
          }}
          title={t('settings.deviceConnections.loadFailed')}
        />
      </StateScreen>
    );
  }

  const canOpenHome = connection.capabilities.includes('agent');
  const canSyncConfiguration = connection.capabilities.includes('configuration');
  // Enterprise providers come from the organization, never from a desktop: the entry stays locked.
  const isConfigurationLocked =
    !capabilityPolicy('desktopConfigImport').canEdit('desktopConfigImport');

  return (
    <SettingsScrollPage gap="section" headerProps={{ title: connection.name }}>
      <Section footer={t('settings.deviceConnections.localNetworkNotice')}>
        <Section.Item
          accessibilityHint={t('common.rename')}
          accessibilityValue={{ text: connection.name }}
          disabled={isRenaming || isRemoving}
          label={t('settings.deviceConnections.name')}
          onPress={requestRename}
          trailing={
            <Text
              className={
                connection.alias === null
                  ? 'min-w-0 shrink text-right text-muted-foreground'
                  : 'min-w-0 shrink text-right text-foreground'
              }
              numberOfLines={1}
            >
              {connection.name}
            </Text>
          }
        />
        <Section.Item
          label={t('settings.deviceConnections.capabilities.label')}
          trailing={
            <Text className="min-w-0 shrink text-right text-muted-foreground" numberOfLines={1}>
              {describeCapabilities(connection.capabilities, t)}
            </Text>
          }
        />
        <Section.Item
          label={t('settings.deviceConnections.statusLabel')}
          trailing={
            <Text
              className={
                connection.status === 'paired'
                  ? 'min-w-0 shrink text-right text-success-subtle-foreground'
                  : 'min-w-0 shrink text-right text-destructive'
              }
              numberOfLines={1}
            >
              {t(`settings.deviceConnections.status.${connection.status}`)}
            </Text>
          }
        />
      </Section>

      {connection.status === 'paired' && (canOpenHome || canSyncConfiguration) ? (
        <Section>
          {canOpenHome ? (
            <Section.Item
              label={t('settings.deviceConnections.openHome')}
              onPress={() => {
                const href = remoteChatHref({ connectionId: connection.id });
                if (baseRoute === '/devices') router.replace(href);
                else {
                  closeCoveredSidebar();
                  router.dismissTo(href);
                }
              }}
            />
          ) : null}
          {canSyncConfiguration ? (
            <Section.Item
              label={t('settings.deviceConnections.syncGuide.entry')}
              locked={isConfigurationLocked}
              onPress={() =>
                router.push({
                  params: {
                    connectionId: connection.id,
                    returnTo: `${baseRoute}/${encodeURIComponent(connection.id)}`,
                  },
                  pathname: '/settings/provider/desktop-sync',
                })
              }
            />
          ) : null}
        </Section>
      ) : null}

      <Section>
        <UuRemoteBindingItem connectionId={connection.id} />
      </Section>

      <Section>
        <Section.Item
          label={t('settings.deviceConnections.location.scan')}
          onPress={() =>
            router.push({
              params: { connectionId: connection.id },
              pathname: `${baseRoute}/scan`,
            })
          }
        />
      </Section>

      <Section>
        <Section.Item
          destructive
          disabled={isRemoving || isRenaming}
          label={t('settings.deviceConnections.remove.action')}
          onPress={requestRemove}
          showChevron={false}
        />
      </Section>
    </SettingsScrollPage>
  );
}

function UuRemoteBindingItem({ connectionId }: { connectionId: string }) {
  const { t } = useTranslation();
  const uuRemote = useBackendModule('uuRemote');
  const remoteDesktop = useUuRemoteAction();
  const binding = useQuery({
    queryKey: queryKeys.uuRemote.binding(connectionId),
    queryFn: () => uuRemote.getBinding(connectionId),
  });
  const status = binding.isPending
    ? t('uuRemote.binding.loading')
    : binding.isError
      ? t('uuRemote.binding.loadFailed')
      : binding.data
        ? t('uuRemote.binding.linked', { id: binding.data.displayId })
        : t('uuRemote.binding.notLinked');

  return (
    <Section.Item
      label={t('uuRemote.bind.title')}
      accessibilityValue={{ text: status }}
      disabled={remoteDesktop.isOpening}
      onPress={() => remoteDesktop.bind({ page: 'device', connectionId })}
      showChevron
      trailing={
        <Text className="min-w-0 shrink text-right text-muted-foreground" numberOfLines={1}>
          {status}
        </Text>
      }
    />
  );
}

function StateScreen({ children, title }: { children: ReactNode; title: string }) {
  return (
    <>
      <RouteHeader title={title} />
      <StateRegion placement="fill" spacing="row">
        {children}
      </StateRegion>
    </>
  );
}
