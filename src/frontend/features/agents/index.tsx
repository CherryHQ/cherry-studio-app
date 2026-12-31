import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import SparkPenIcon from '@cherrystudio/app-icons/icons/spark-pen';
import {
  ContentState,
  type MenuItem,
  Tabs,
  useAlert,
  useToast,
  IdentityList,
} from '@cherrystudio/ui/components';
import { PageContainer, ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { type AccessibilityProps, type ViewProps } from 'react-native';

import { useTeamAgentState, useTeamDirectorySync } from '@/frontend/appShell/conversation/team';
import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import {
  chatRouteParams,
  remoteChatHref,
  teamChatHref,
  useChatSource,
} from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useOptionalNavigationShellActions } from '@/frontend/appShell/navigationShell/state';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { InlineSearch, useInlineSearch } from '@/frontend/components/InlineSearch';
import {
  ManagedMark,
  useManagedLabel,
  withPolicy,
  withResourcePolicy,
} from '@/frontend/components/Policy';
import {
  SelectionControls,
  SelectionProvider,
  type SelectionSource,
  useListBottomInset,
  usePendingDeletionIds,
  useRegisterSelectionSource,
  useSelectionActions,
  useSelectionState,
} from '@/frontend/components/Selection';
import { useReorder } from '@/frontend/data';
import { dataApiCollectionFilters } from '@/frontend/data/utils/optimisticQueryUpdate';
import { reorderLocally } from '@/frontend/data/utils/reorder';
import {
  useAgentMutations,
  useAgentsApi,
  useHasReplyingAgentSessions,
} from '@/frontend/hooks/agent';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';
import { useI18n, type TextKey } from '@/frontend/i18n';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import { agentPolicy } from '@/shared/data/managedPolicy';
import type { Agent } from '@/shared/data/types/agent';

import { RemoteAgentListSection } from './RemoteAgentListSection';
import { TeamAgentListSection } from './TeamAgentListSection';

const agentSelectionScope = 'agents';

type AgentListExtraData = {
  canReorder: boolean;
  groupSize: number;
  isDeletionPending: boolean;
  isEditing: boolean;
  lastId: string | undefined;
  onDelete: (agent: Agent) => void;
  onEdit: (agentId: string) => void;
  onMoveToTop: (index: number) => void;
  onOpenChat: (agentId: string) => void;
  onStartSelection: (agentId: string) => void;
  onToggle: (agentId: string) => void;
  selectedIds: ReadonlySet<string>;
};

function AgentListScreenBody({
  activeTab,
  chatSource,
  hasTeam,
  isRemoteEnvironment,
  openRemote,
  openTeam,
  remoteTarget,
  setSelectedTab,
  teamState,
}: {
  activeTab: 'local' | 'team';
  chatSource: ReturnType<typeof useChatSource>['source'];
  hasTeam: boolean;
  isRemoteEnvironment: boolean;
  openRemote: ReturnType<typeof useChatSource>['openRemote'];
  openTeam: ReturnType<typeof useChatSource>['openTeam'];
  remoteTarget: ReturnType<typeof useChatSource>['remoteTarget'];
  setSelectedTab: (next: 'local' | 'team') => void;
  teamState: ReturnType<typeof useTeamAgentState>['state'];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { connections } = useDesktopConnections();
  const shellActions = useOptionalNavigationShellActions();
  const remoteDeviceName = isRemoteEnvironment
    ? connections.find((connection) => connection.id === remoteTarget.connectionId)?.name
    : undefined;
  const isLocalListActive = !isRemoteEnvironment && activeTab === 'local';
  const { agents, error, isLoading, refetch } = useAgentsApi({ enabled: isLocalListActive });
  const { deleteAgents } = useAgentMutations();
  const hasReplyingAgentSessions = useHasReplyingAgentSessions();
  const checkAgentDeleteAllowed = useCallback(
    (
      ids: readonly string[],
      blockedKey: TextKey,
      failedKey: TextKey,
    ): boolean | Promise<boolean> => {
      const replying = hasReplyingAgentSessions(ids);
      const report = (blocked: boolean) => {
        if (blocked) toast.show({ label: t(blockedKey), variant: 'warning' });
        return !blocked;
      };
      return typeof replying === 'boolean'
        ? report(replying)
        : replying.then(report, () => {
            toast.show({ label: t(failedKey), variant: 'danger' });
            return false;
          });
    },
    [hasReplyingAgentSessions, t, toast],
  );
  const { enterEditing, exitEditing, toggleId } = useSelectionActions();
  const { isDeletionPending, isEditing, selectedIds } = useSelectionState();
  const pendingDeletionIds = usePendingDeletionIds(agentSelectionScope);
  const bottomInset = useListBottomInset();
  const visibleAgents = useMemo(
    () => agents.filter((agent) => !pendingDeletionIds.has(agent.id)),
    [agents, pendingDeletionIds],
  );
  const {
    isFiltering,
    query,
    results: listedAgents,
    setQuery,
  } = useInlineSearch({
    fields: (agent: Agent) => [agent.name, agent.modelName],
    items: visibleAgents,
  });
  const { reorder: reorderAgents } = useReorder<Agent>({
    getId: (agent) => agent.id,
    onError: () => toast.show({ label: t('common.reorderFailed'), variant: 'danger' }),
    queryFilters: [dataApiCollectionFilters('/agents')],
    resource: '/agents',
  });
  const canReorderAgents =
    !isEditing && !isFiltering && !isDeletionPending && listedAgents.length > 1;
  const agentIds = useMemo(() => listedAgents.map((agent) => agent.id), [listedAgents]);

  const handleReorderAgent = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (!canReorderAgents) return;
      void reorderAgents(listedAgents, reorderLocally(listedAgents, fromIndex, toIndex));
    },
    [canReorderAgents, listedAgents, reorderAgents],
  );

  const handleMoveToTop = useCallback(
    (fromIndex: number) => {
      handleReorderAgent(fromIndex, 0);
    },
    [handleReorderAgent],
  );

  const selectionSource = useMemo<SelectionSource>(
    () => ({
      canDeleteSelected: (ids) =>
        checkAgentDeleteAllowed(
          ids,
          'agent.selection.deleteBlockedWhileRunning',
          'agent.selection.deleteFailed',
        ),
      copy: {
        deleteFailed: 'agent.selection.deleteFailed',
        deleteMessage: 'agent.selection.deleteMessage',
        deleteTitle: 'agent.selection.deleteTitle',
      },
      deleteSelected: async (ids) => {
        await deleteAgents(ids);
      },
      // Selection deletes, so it skips Agents the user cannot delete.
      getAllIds: () =>
        listedAgents.flatMap((agent) => (agentPolicy(agent).canDelete ? [agent.id] : [])),
    }),
    [checkAgentDeleteAllowed, deleteAgents, listedAgents],
  );
  useRegisterSelectionSource(agentSelectionScope, selectionSource);

  const handleStartSelection = useCallback(
    (agentId: string) => {
      if (isEditing || isDeletionPending) {
        return;
      }
      enterEditing();
      toggleId(agentId);
    },
    [enterEditing, isDeletionPending, isEditing, toggleId],
  );

  const handleDeleteAgent = useCallback(
    (agent: Agent) => {
      if (isEditing || isDeletionPending || !agentPolicy(agent).canDelete) {
        return;
      }
      const runWithGuard = (proceed: () => void) => {
        const allowed = checkAgentDeleteAllowed(
          [agent.id],
          'agent.deleteBlockedWhileRunning',
          'agent.toast.deleteFailed',
        );
        if (allowed === false) return;
        if (allowed === true) {
          proceed();
          return;
        }
        void allowed.then((ok) => {
          if (ok) proceed();
        });
      };
      runWithGuard(() => {
        alert.confirm({
          confirmLabel: t('common.delete'),
          description: t('agent.delete.message', { name: agent.name }),
          onConfirm: () => {
            runWithGuard(() => {
              void deleteAgents([agent.id]).catch(() => {
                toast.show({ label: t('agent.toast.deleteFailed'), variant: 'danger' });
              });
            });
          },
          role: 'destructive',
          title: t('agent.delete.title'),
        });
      });
    },
    [alert, checkAgentDeleteAllowed, deleteAgents, isDeletionPending, isEditing, t, toast],
  );

  const openCreateAgent = useCallback(() => {
    router.push(destinations.createAgent());
  }, [router]);
  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('agent.actions.create'),
        icon: PlusIcon,
        key: 'create-agent',
        nativeIcon: require('@/assets/header-toolbar/plus.png'),
        onPress: openCreateAgent,
        type: 'icon',
      },
    ],
    [openCreateAgent, t],
  );
  const openAgentEditor = useCallback(
    (agentId: string) => {
      router.push(destinations.agentEditor({ agentId }));
    },
    [router],
  );
  const openAgentChat = useCallback(
    (agentId: string) => {
      const href = {
        pathname: '/' as const,
        params: chatRouteParams({ agentId, kind: 'draft' }),
      };
      if (shellActions && chatSource !== 'local') {
        shellActions.navigateToDestination('chat');
        router.replace(href);
        return;
      }
      router.navigate(href);
    },
    [chatSource, router, shellActions],
  );
  const openRemoteAgentChat = useCallback(
    (agentId: string) => {
      if (!remoteTarget.connectionId) return;
      const target = { connectionId: remoteTarget.connectionId, agentId };
      if (shellActions) {
        shellActions.navigateToDestination('chat');
        openRemote(target);
      } else {
        router.navigate(remoteChatHref(target));
      }
    },
    [openRemote, remoteTarget.connectionId, router, shellActions],
  );
  const openTeamAgentChat = useCallback(
    (agentId: string) => {
      if (!teamState.context) return;
      if (shellActions) {
        shellActions.navigateToDestination('chat');
        openTeam({ bindingId: teamState.context.bindingId, agentId });
      } else {
        router.navigate(teamChatHref({ bindingId: teamState.context.bindingId, agentId }));
      }
    },
    [openTeam, router, shellActions, teamState.context],
  );
  const listExtraData = useMemo<AgentListExtraData>(
    () => ({
      canReorder: canReorderAgents,
      groupSize: listedAgents.length,
      isDeletionPending,
      isEditing,
      lastId: listedAgents.at(-1)?.id,
      onDelete: handleDeleteAgent,
      onEdit: openAgentEditor,
      onMoveToTop: handleMoveToTop,
      onOpenChat: openAgentChat,
      onStartSelection: handleStartSelection,
      onToggle: toggleId,
      selectedIds,
    }),
    [
      canReorderAgents,
      handleDeleteAgent,
      handleMoveToTop,
      handleStartSelection,
      isDeletionPending,
      isEditing,
      listedAgents,
      openAgentChat,
      openAgentEditor,
      selectedIds,
      toggleId,
    ],
  );
  const renderAgentItem = useCallback(
    ({ extraData, index, item }: LegendListRenderItemProps<Agent>) => (
      <AgentSortableListItem
        extraData={extraData as AgentListExtraData}
        index={index}
        item={item}
      />
    ),
    [],
  );
  const listEmpty = isFiltering ? (
    <StateRegion>
      <ContentState.Empty title={t('agent.list.noResults')} />
    </StateRegion>
  ) : isLoading ? (
    <StateRegion>
      <ContentState.Loading title={t('agent.list.loading')} />
    </StateRegion>
  ) : error ? (
    <StateRegion>
      <ContentState.Error
        primaryAction={{
          children: t('agent.actions.retry'),
          onPress: () => void refetch(),
        }}
        title={t('agent.list.loadFailed')}
      />
    </StateRegion>
  ) : (
    <StateRegion>
      <ContentState.Empty
        description={t('agent.list.emptyDescription')}
        primaryAction={{
          accessibilityLabel: t('agent.actions.create'),
          children: t('agent.actions.create'),
          onPress: openCreateAgent,
        }}
        prominence="prominent"
        title={t('agent.list.emptyTitle')}
      />
    </StateRegion>
  );

  const isLocalEditing = !isRemoteEnvironment && activeTab === 'local' && isEditing;

  return (
    <>
      <RouteHeader
        rightActions={!isRemoteEnvironment && activeTab === 'local' ? rightActions : undefined}
        selection={
          isLocalEditing ? { onExit: exitEditing, selectedCount: selectedIds.size } : undefined
        }
        title={isRemoteEnvironment && remoteDeviceName ? remoteDeviceName : t('agent.list.title')}
      />
      <ContentStack size="fill">
        {isLocalEditing ? null : (
          <PageContainer gutter="none" maxWidth="reading">
            <InlineSearch onChangeText={setQuery} value={query} />
          </PageContainer>
        )}
        {!isRemoteEnvironment && hasTeam && !isLocalEditing ? (
          <IdentityList.Controls>
            <Tabs
              accessibilityLabel={t('agent.list.title')}
              items={[
                { label: t('agent.list.myAgents'), testID: 'agents-tab-local', value: 'local' },
                { label: t('teamAgent.title'), testID: 'agents-tab-team', value: 'team' },
              ]}
              layout="hug"
              onValueChange={(next) => {
                if (isEditing) exitEditing();
                setSelectedTab(next);
              }}
              value={activeTab}
              variant="pill"
            />
          </IdentityList.Controls>
        ) : null}
        {isRemoteEnvironment ? (
          <RemoteAgentListSection
            bottomInset={bottomInset}
            connectionId={remoteTarget.connectionId}
            isFiltering={isFiltering}
            onSelectAgent={openRemoteAgentChat}
            query={query}
          />
        ) : activeTab === 'team' ? (
          <TeamAgentListSection
            bottomInset={bottomInset}
            isFiltering={isFiltering}
            onSelectAgent={openTeamAgentChat}
            query={query}
          />
        ) : (
          <>
            <IdentityList.Ordered
              testID="agent-list-sortable"
              group={
                canReorderAgents
                  ? {
                      groupId: 'agents',
                      itemIds: agentIds,
                      onReorder: ({ fromIndex, toIndex }) => handleReorderAgent(fromIndex, toIndex),
                    }
                  : undefined
              }
              bottomInset={bottomInset}
              data={listedAgents}
              extraData={listExtraData}
              keyExtractor={agentKeyExtractor}
              ListEmptyComponent={listEmpty}
              renderItem={renderAgentItem}
            />
            <SelectionControls scope={agentSelectionScope} />
          </>
        )}
      </ContentStack>
    </>
  );
}

export function AgentListScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const requestedTab = getSingleRouteParam(params.tab);
  const validRequestedTab =
    requestedTab === 'local' || requestedTab === 'team' ? requestedTab : undefined;
  const { module: teamModule, state: teamState } = useTeamAgentState();
  useTeamDirectorySync(teamModule, teamState.context?.key);
  const { openRemote, openTeam, remoteTarget, source: chatSource } = useChatSource();
  const isRemoteEnvironment = chatSource === 'remote';
  const phoneDefaultTab: 'local' | 'team' = chatSource === 'team' ? 'team' : 'local';
  const [tabState, setTabState] = useState<{
    source: 'local' | 'team';
    tab: 'local' | 'team';
  }>(() => ({ source: phoneDefaultTab, tab: validRequestedTab ?? phoneDefaultTab }));
  if (tabState.source !== phoneDefaultTab) {
    setTabState({ source: phoneDefaultTab, tab: validRequestedTab ?? phoneDefaultTab });
  }
  const selectedTab = validRequestedTab ?? tabState.tab;
  const setSelectedTab = useCallback(
    (next: 'local' | 'team') => {
      setTabState({ source: phoneDefaultTab, tab: next });
      if (validRequestedTab) {
        router.setParams?.({ tab: undefined });
      }
    },
    [phoneDefaultTab, router, validRequestedTab],
  );
  const hasTeam =
    Boolean(teamState.context) &&
    (teamState.agents.length > 0 ||
      (selectedTab === 'team' &&
        teamState.phase === 'error' &&
        teamState.failure !== 'not-visible'));
  const activeTab = hasTeam ? selectedTab : 'local';

  return (
    <SelectionProvider enabled={!isRemoteEnvironment && activeTab === 'local'}>
      <AgentListScreenBody
        activeTab={activeTab}
        chatSource={chatSource}
        hasTeam={hasTeam}
        isRemoteEnvironment={isRemoteEnvironment}
        openRemote={openRemote}
        openTeam={openTeam}
        remoteTarget={remoteTarget}
        setSelectedTab={setSelectedTab}
        teamState={teamState}
      />
    </SelectionProvider>
  );
}

function agentKeyExtractor(agent: Agent) {
  return agent.id;
}

const AgentSortableListItem = withResourcePolicy(
  withPolicy(
    function AgentSortableListItemView({
      extraData,
      index,
      isSelectable = true,
      item,
    }: {
      extraData: AgentListExtraData;
      index: number;
      isSelectable?: boolean;
      item: Agent;
    }) {
      const { t } = useI18n();
      const {
        canReorder,
        groupSize,
        isDeletionPending,
        isEditing,
        lastId,
        onDelete,
        onEdit,
        onMoveToTop,
        onOpenChat,
        onStartSelection,
        onToggle,
        selectedIds,
      } = extraData;
      const isFirst = index === 0;
      const isSelected = selectedIds.has(item.id);
      const canMove = canReorder && groupSize > 1;
      const menuItems: MenuItem[] =
        isEditing || isDeletionPending
          ? []
          : [
              {
                id: 'edit',
                label: t('agent.edit.title'),
                onPress: () => onEdit(item.id),
              },
              ...(canMove && index > 0
                ? [
                    {
                      id: 'move-to-top',
                      label: t('common.moveToTop'),
                      onPress: () => onMoveToTop(index),
                    },
                  ]
                : []),
              ...(isSelectable
                ? [
                    {
                      id: 'select',
                      label: t('agent.selection.start'),
                      onPress: () => onStartSelection(item.id),
                    },
                    {
                      destructive: true,
                      id: 'delete',
                      label: t('common.delete'),
                      onPress: () => onDelete(item),
                    },
                  ]
                : []),
            ];

      return (
        <IdentityList.Item
          accessibilityLabels={{
            moveDown: t('common.moveDown', { name: item.name }),
            moveToTop: t('common.moveToTop'),
            moveUp: t('common.moveUp', { name: item.name }),
          }}
          disabled={isEditing || isDeletionPending}
          groupId="agents"
          groupSize={groupSize}
          id={item.id}
          index={index}
          menuItems={menuItems}
          movable={canMove}
          renderOverlay={() => (
            <IdentityList.Slice first={isFirst} last={item.id === lastId} overlay>
              <AgentListRow
                agent={item}
                isEditing={false}
                isSelected={false}
                onEdit={onEdit}
                onOpenChat={onOpenChat}
                onToggle={onToggle}
              />
            </IdentityList.Slice>
          )}
        >
          <AgentSortableSlice
            agent={item}
            isEditing={isEditing}
            isFirst={isFirst}
            isLast={item.id === lastId}
            isSelected={isSelected}
            onEdit={onEdit}
            onOpenChat={onOpenChat}
            onToggle={onToggle}
          />
        </IdentityList.Item>
      );
    },
    (policy) => ({ isSelectable: policy.canDelete }),
  ),
  ({ item }) => agentPolicy(item),
);

function AgentSortableSlice({
  accessibilityActions,
  agent,
  isEditing,
  isFirst,
  isLast,
  isSelected,
  onAccessibilityAction,
  onEdit,
  onOpenChat,
  onToggle,
}: {
  accessibilityActions?: AccessibilityProps['accessibilityActions'];
  agent: Agent;
  isEditing: boolean;
  isFirst: boolean;
  isLast: boolean;
  isSelected: boolean;
  onAccessibilityAction?: ViewProps['onAccessibilityAction'];
  onEdit: (agentId: string) => void;
  onOpenChat: (agentId: string) => void;
  onToggle: (agentId: string) => void;
}) {
  return (
    <IdentityList.Slice first={isFirst} last={isLast}>
      <AgentListRow
        accessibilityActions={accessibilityActions}
        agent={agent}
        isEditing={isEditing}
        isSelected={isSelected}
        onAccessibilityAction={onAccessibilityAction}
        onEdit={onEdit}
        onOpenChat={onOpenChat}
        onToggle={onToggle}
      />
    </IdentityList.Slice>
  );
}

type AgentListRowProps = {
  accessibilityActions?: AccessibilityProps['accessibilityActions'];
  agent: Agent;
  isEditing: boolean;
  isSelected: boolean;
  /** Selection deletes, so only a deletable Agent joins it. */
  isSelectable?: boolean;
  onAccessibilityAction?: ViewProps['onAccessibilityAction'];
  onEdit: (agentId: string) => void;
  onOpenChat: (agentId: string) => void;
  onToggle: (agentId: string) => void;
};

const AgentListRowView = memo(function AgentListRow({
  accessibilityActions,
  agent,
  isEditing,
  isSelectable = true,
  isSelected,
  onAccessibilityAction,
  onEdit,
  onOpenChat,
  onToggle,
}: AgentListRowProps) {
  const { t } = useI18n();
  const accessibilityLabel = useManagedLabel(agent.name);

  return (
    <IdentityList.Row
      layout="sortable"
      accessibilityLabel={accessibilityLabel}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      testID={`agent-list-${agent.id}`}
      avatar={<AgentAvatar avatar={agent.avatar} name={agent.name} uri={agent.avatarUri} />}
      title={agent.name}
      mark={<ManagedMark />}
      description={agent.modelName ?? t('agent.model.none')}
      onPress={() => (isEditing ? onToggle(agent.id) : onOpenChat(agent.id))}
      selection={
        isEditing
          ? { locked: !isSelectable, recyclingKey: agent.id, selected: isSelected }
          : undefined
      }
      action={{
        icon: SparkPenIcon,
        label: t('common.edit'),
        onPress: () => onEdit(agent.id),
        testID: `agent-edit-${agent.id}`,
      }}
    />
  );
});

/** Each row follows its own Agent's policy. */
const AgentListRow = withResourcePolicy(
  withPolicy(AgentListRowView, (policy) => ({ isSelectable: policy.canDelete })),
  ({ agent }) => agentPolicy(agent),
);
