import { Drawer, type RenderDrawerViewport, ContentState } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { memo, type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  ConversationSourceBoundary,
  useConversationSourceState,
} from '@/frontend/appShell/conversation';
import { useChatSource } from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';

export const SidebarDesktopSource = memo(function SidebarDesktopSource({
  header,
  navigationRow,
  renderViewport,
  showLoading,
  children,
}: {
  header: ReactNode;
  showLoading: boolean;
  navigationRow: ReactNode;
  renderViewport: RenderDrawerViewport;
  children: (header: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { remoteTarget } = useChatSource();
  const { connections, isLoading: isLoadingDevices } = useDesktopConnections();
  const connectionId = remoteTarget.connectionId;
  const isSelectingDevice =
    isLoadingDevices || connections.some((connection) => connection.status === 'paired');
  const selectedName = connections.find((connection) => connection.id === connectionId)?.name ?? '';
  const remoteHeader = useMemo(
    () => (
      <RemoteSidebarHeader
        header={header}
        status={<RemoteConnectionStatus name={selectedName} />}
      />
    ),
    [header, selectedName],
  );
  const loading = showLoading ? (
    <Drawer.Inset role="loading">
      <ContentState.Loading title={t('remoteAgent.loading')} />
    </Drawer.Inset>
  ) : null;
  const fallback = (content: ReactNode) =>
    renderViewport(
      <>
        {navigationRow}
        <RemoteSidebarHeader header={header} />
        {content}
      </>,
    );
  return connectionId ? (
    <ConversationSourceBoundary
      key={connectionId}
      source={{ kind: 'desktop', connectionId }}
      fallback={(state) =>
        fallback(
          state === 'loading' ? (
            loading
          ) : (
            <Drawer.Inset role="state">
              <ContentState.Error title={t('remoteAgent.loadFailed')} />
            </Drawer.Inset>
          ),
        )
      }
    >
      {children(remoteHeader)}
    </ConversationSourceBoundary>
  ) : (
    fallback(
      isSelectingDevice ? (
        loading
      ) : (
        <Drawer.Inset role="state">
          <ContentState.Empty
            title={t('settings.deviceConnections.empty')}
            description={t('settings.deviceConnections.emptyDescription')}
            primaryAction={{
              children: t('settings.deviceConnections.scan.action'),
              onPress: () => router.push(destinations.scan()),
            }}
          />
        </Drawer.Inset>
      ),
    )
  );
});

function RemoteSidebarHeader({ header, status }: { header: ReactNode; status?: ReactNode }) {
  return (
    <Drawer.Heading withStatus status={status}>
      {header}
    </Drawer.Heading>
  );
}

function RemoteConnectionStatus({ name }: { name: string }) {
  const { t } = useTranslation();
  const { availability } = useConversationSourceState();
  return availability.state === 'enabled' ? (
    <Drawer.Status
      state="success"
      accessibilityLabel={t('remoteAgent.connected', { name })}
      testID="sidebar-remote-connected"
    />
  ) : null;
}
