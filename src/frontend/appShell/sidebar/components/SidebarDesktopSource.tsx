import { ContentState } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import {
  ConversationSourceBoundary,
  useConversationSourceState,
} from '@/frontend/appShell/conversation';
import { useChatSource } from '@/frontend/appShell/navigation/chat';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';

import type { RenderSidebarViewport } from './SidebarBranchScrollView';

export function SidebarDesktopSource({
  header,
  navigationRow,
  renderViewport,
  showLoading,
  children,
}: {
  header: ReactNode;
  showLoading: boolean;
  navigationRow: ReactNode;
  renderViewport: RenderSidebarViewport;
  children: (header: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { remoteTarget } = useChatSource();
  const { connections, isLoading: isLoadingDevices } = useDesktopConnections();
  const connectionId = remoteTarget.connectionId;
  const isSelectingDevice =
    isLoadingDevices || connections.some((connection) => connection.status === 'paired');
  const selected = connections.find((connection) => connection.id === connectionId);
  const loading = showLoading ? (
    <View className="py-4">
      <ContentState.Loading title={t('remoteAgent.loading')} />
    </View>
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
            <View className="px-5 py-4">
              <ContentState.Error title={t('remoteAgent.loadFailed')} />
            </View>
          ),
        )
      }
    >
      {children(
        <RemoteSidebarHeader
          header={header}
          status={<RemoteConnectionStatus name={selected?.name ?? ''} />}
        />,
      )}
    </ConversationSourceBoundary>
  ) : (
    fallback(
      isSelectingDevice ? (
        loading
      ) : (
        <View className="px-5 py-4">
          <ContentState.Empty
            title={t('settings.deviceConnections.empty')}
            description={t('settings.deviceConnections.emptyDescription')}
            primaryAction={{
              children: t('settings.deviceConnections.scan.action'),
              onPress: () => router.push('/settings/device-connections/scan'),
            }}
          />
        </View>
      ),
    )
  );
}

function RemoteSidebarHeader({ header, status }: { header: ReactNode; status?: ReactNode }) {
  return (
    <View className="flex-row items-center gap-2 px-5 pt-4 pb-1">
      {header}
      <View className="size-1.5 shrink-0">{status}</View>
    </View>
  );
}

function RemoteConnectionStatus({ name }: { name: string }) {
  const { t } = useTranslation();
  const { availability } = useConversationSourceState();
  return availability.state === 'enabled' ? (
    <View
      accessible
      accessibilityLabel={t('remoteAgent.connected', { name })}
      accessibilityRole="image"
      className="size-1.5 shrink-0 rounded-full bg-success"
      testID="sidebar-remote-connected"
    />
  ) : null;
}
