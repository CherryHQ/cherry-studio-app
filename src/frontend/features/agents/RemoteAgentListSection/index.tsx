import { Button, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack, PageContainer, StateRegion } from '@cherrystudio/ui/layout';
import { useIsFocused, useRouter } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';

import {
  type AgentSummary,
  ConversationSourceBoundary,
  useConversationAgents,
  useConversationSource,
  useConversationSourceState,
} from '@/frontend/appShell/conversation';
import {
  RemoteAgentDetailSheet,
  useRemoteAgentAvatarUri,
  useRemoteCatalogSync,
} from '@/frontend/appShell/conversation/remote';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { ConversationStatus } from '@/frontend/components/ConversationStatus';
import { useBackendModule } from '@/frontend/data';
import { useAutoLoadNextPage } from '@/frontend/data/hooks';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';
import { useI18n } from '@/frontend/i18n';
import { matchesSearchKeywords, toSearchKeywords } from '@/frontend/utils/search';

import { ExternalAgentDirectoryList } from '../ExternalAgentDirectoryList';

type RemoteAgentListSectionProps = {
  bottomInset: number;
  connectionId?: string;
  isFiltering: boolean;
  onSelectAgent: (agentId: string) => void;
  query: string;
};

/**
 * Paired Desktop Agent directory shown under the Agents tab whenever the active chat environment
 * is a remote desktop, reusing `ConversationSourceBoundary`, `ExternalAgentDirectoryList`, and
 * `RemoteAgentDetailSheet`.
 */
export function RemoteAgentListSection({
  bottomInset,
  connectionId,
  isFiltering,
  onSelectAgent,
  query,
}: RemoteAgentListSectionProps) {
  const { t } = useI18n();
  const router = useRouter();
  const { connections, isLoading: isLoadingDevices } = useDesktopConnections();
  const isSelectingDevice =
    isLoadingDevices || connections.some((connection) => connection.status === 'paired');

  if (!connectionId) {
    return (
      <StateRegion>
        {isSelectingDevice ? (
          <ContentState.Loading
            accessibilityLabel={t('remoteAgent.loading')}
            title={t('remoteAgent.loading')}
          />
        ) : (
          <ContentState.Empty
            description={t('settings.deviceConnections.emptyDescription')}
            primaryAction={{
              children: t('settings.deviceConnections.scan.action'),
              onPress: () => router.push(destinations.scan()),
            }}
            title={t('settings.deviceConnections.empty')}
          />
        )}
      </StateRegion>
    );
  }

  return (
    <ConversationSourceBoundary
      key={connectionId}
      source={{ kind: 'desktop', connectionId }}
      fallback={(state) => (
        <StateRegion>
          {state === 'loading' ? (
            <ContentState.Loading
              accessibilityLabel={t('remoteAgent.loading')}
              title={t('remoteAgent.loading')}
            />
          ) : (
            <ContentState.Error title={t('remoteAgent.loadFailed')} />
          )}
        </StateRegion>
      )}
    >
      <RemoteAgentDirectoryBody
        bottomInset={bottomInset}
        connectionId={connectionId}
        isFiltering={isFiltering}
        onSelectAgent={onSelectAgent}
        query={query}
      />
    </ConversationSourceBoundary>
  );
}

function RemoteAgentDirectoryBody({
  bottomInset,
  connectionId,
  isFiltering,
  onSelectAgent,
  query,
}: {
  bottomInset: number;
  connectionId: string;
  isFiltering: boolean;
  onSelectAgent: (agentId: string) => void;
  query: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const isFocused = useIsFocused();
  const desktopConnections = useBackendModule('desktopConnections');
  const { availability } = useConversationSourceState();
  useRemoteCatalogSync(isFocused && availability.state === 'enabled', { syncAttention: false });
  const agents = useConversationAgents();
  useAutoLoadNextPage({
    needsMore: isFocused && agents.hasNextPage,
    hasNextPage: agents.hasNextPage,
    isFetching: agents.isFetching,
    hasError: agents.isError,
    progress: agents.data,
    fetchNextPage: () => agents.fetchNextPage({ cancelRefetch: false }),
  });
  const [detailAgentId, setDetailAgentId] = useState<string>();
  const [detailOpen, setDetailOpen] = useState(false);

  const selectedDetailAgent = detailAgentId
    ? agents.items.find((agent) => agent.id === detailAgentId)
    : undefined;

  const keywords = useMemo(() => toSearchKeywords(query), [query]);
  const filteredAgents = useMemo(() => {
    if (keywords.length === 0) return agents.items;
    return agents.items.filter((agent) =>
      matchesSearchKeywords(keywords, [
        agent.name,
        agent.modelName,
        agent.groupName,
        agent.presetId,
      ]),
    );
  }, [agents.items, keywords]);

  const handleOpenDetail = useCallback((agentId: string) => {
    setDetailAgentId(agentId);
    setDetailOpen(true);
  }, []);
  const handleCloseDetail = useCallback(() => {
    setDetailOpen(false);
  }, []);
  const handleDetailClosed = useCallback(() => {
    setDetailAgentId(undefined);
  }, []);
  const handleRetry = useCallback(() => {
    void agents.refetch();
  }, [agents]);
  const handleRepair = useCallback(() => {
    router.push('/settings/device-connections');
  }, [router]);
  const handleReconnect = useCallback(() => {
    void desktopConnections.reconnect(connectionId);
  }, [connectionId, desktopConnections]);
  const handleOpenDeviceSettings = useCallback(() => {
    router.push(destinations.device({ connectionId }));
  }, [connectionId, router]);

  const renderRow = useCallback(
    (item: AgentSummary) => {
      const description =
        item.modelName ??
        (item.modelDefaultKind === 'native-default'
          ? t('remoteAgent.detail.cliDefaultModel')
          : t('agent.model.none'));

      return {
        accessibilityLabel: item.name,
        avatar: (
          <RemoteAgentRowAvatar
            avatar={item.avatar}
            avatarUri={item.avatarUri}
            emoji={item.emoji}
            name={item.name}
            remoteAvatar={item.remoteAvatar}
          />
        ),
        description,
        detailAction: {
          label: t('agent.details'),
          onPress: () => handleOpenDetail(item.id),
          testID: `remote-agent-detail-${item.id}`,
        },
        rowTestID: `remote-agent-list-${item.id}`,
        title: item.name,
      };
    },
    [handleOpenDetail, t],
  );

  const showStatusNotice = availability.state !== 'enabled';
  const showCachedNotice = Boolean(agents.isCachedCatalog && agents.items.length > 0);
  const showPartialRetry = Boolean(agents.isError && agents.items.length > 0);
  const listHeader =
    showStatusNotice || showCachedNotice || showPartialRetry ? (
      <PageContainer gutter="none" maxWidth="reading">
        <ContentStack gap="compact">
          {showStatusNotice ? (
            <ConversationStatus
              availability={availability}
              onOpenDeviceSettings={handleOpenDeviceSettings}
              onReconnect={handleReconnect}
              onRepair={handleRepair}
              placement="page"
            />
          ) : null}
          {showCachedNotice ? (
            <Typography.Description>{t('remoteAgent.cachedCatalog')}</Typography.Description>
          ) : null}
          {showPartialRetry ? (
            <Button onPress={handleRetry} variant="ghost">
              {t('common.retry')}
            </Button>
          ) : null}
        </ContentStack>
      </PageContainer>
    ) : undefined;

  return (
    <>
      <ExternalAgentDirectoryList
        bottomInset={bottomInset}
        context={undefined}
        emptyTitle={t('remoteAgent.noAgents')}
        errorTitle={t('remoteAgent.loadFailed')}
        hideEmpty={showStatusNotice && !agents.data}
        isError={Boolean(agents.isError && !agents.data)}
        isFiltering={isFiltering}
        isLoading={Boolean(agents.isLoading)}
        items={filteredAgents}
        listHeader={listHeader}
        loadingAccessibilityLabel={t('remoteAgent.loading')}
        onRetry={handleRetry}
        onSelectAgent={onSelectAgent}
        renderRow={renderRow}
        testID="remote-agent-list"
      />
      {selectedDetailAgent ? (
        <RemoteAgentListDetailSheet
          agent={selectedDetailAgent}
          onClose={handleCloseDetail}
          onClosed={handleDetailClosed}
          open={detailOpen}
        />
      ) : null}
    </>
  );
}

const RemoteAgentRowAvatar = memo(function RemoteAgentRowAvatar({
  avatar,
  avatarUri,
  emoji,
  name,
  remoteAvatar,
}: Pick<AgentSummary, 'avatar' | 'avatarUri' | 'emoji' | 'name' | 'remoteAvatar'>) {
  const { catalog } = useConversationSource();
  const remoteAvatarUri = useRemoteAgentAvatarUri(remoteAvatar, catalog);

  return (
    <AgentAvatar avatar={avatar} emoji={emoji} name={name} uri={remoteAvatarUri ?? avatarUri} />
  );
});

function RemoteAgentListDetailSheet({
  agent,
  open,
  onClose,
  onClosed,
}: {
  agent: AgentSummary;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const { catalog } = useConversationSource();
  const remoteAvatarUri = useRemoteAgentAvatarUri(agent.remoteAvatar, catalog);

  return (
    <RemoteAgentDetailSheet
      agent={agent}
      agentAvatarUri={remoteAvatarUri ?? agent.avatarUri ?? undefined}
      onClose={onClose}
      onClosed={onClosed}
      open={open}
    />
  );
}
