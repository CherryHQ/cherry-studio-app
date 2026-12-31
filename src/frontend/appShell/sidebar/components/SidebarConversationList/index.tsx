import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import PinIcon from '@cherrystudio/app-icons/icons/pin';
import {
  ContextMenu,
  ContentState,
  DisclosureChevron,
  DisclosureContent,
  Glyph,
  SelectionIndicator,
  Drawer,
  type RenderDrawerViewport,
  useDrawerBranchLayoutRefresh,
  useDrawerBranchTransition,
  type DrawerBranchPosition,
  type DrawerBranchAction,
  type DrawerBranchAncestor,
  useAlert,
  useToast,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, drawerMetrics } from '@cherrystudio/ui/layout';
import { useLoadingFeedback } from '@cherrystudio/ui/utils';
import type { LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useRouter } from 'expo-router';
import {
  type ComponentProps,
  type ReactNode,
  createContext,
  memo,
  startTransition,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  type AgentRef,
  type AgentSummary,
  ConversationSourceScope,
  type ConversationSummary,
  type ConversationListStatus,
  isReplyingListStatus,
  useConversationAgents,
  useConversationSessions,
  useConversationSessionChildren,
  useConversationSessionPath,
  useConversationSource,
  useConversationSourceState,
  useConversationPreview,
  useConversationAgentStatus,
} from '@/frontend/appShell/conversation';
import { useRemoteAgentAvatarUri } from '@/frontend/appShell/conversation/remote';
import {
  TeamCatalogErrorNotice,
  useOptionalTeamCatalogOverlay,
} from '@/frontend/appShell/conversation/team';
import { ContextMenuLink, type ContextMenuLinkItem } from '@/frontend/appShell/navigation';
import {
  conversationHref,
  type RemoteChatTarget,
  type TeamChatTarget,
  useConversationTarget,
  useOptionalChatSource,
} from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useExportConversation } from '@/frontend/appShell/sharing';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { CloudMark } from '@/frontend/components/CloudMark';
import { ConversationStatus } from '@/frontend/components/ConversationStatus';
import { useBackendModule } from '@/frontend/data';
import { usePreference } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
import { appSidebar } from '@/frontend/utils/constants';

import { useSidebarActions } from '../../context';
import { useSidebarPresence } from '../../hooks/useSidebarPresence';
import { useSidebarSelection, useSidebarSelectionSnapshot } from '../../SidebarSelectionProvider';
import { mergeCatalogAgents, mergeCatalogSessions } from '../../utils/mergeCatalogItems';

type RegisterEndReached = (handler?: () => void) => void;
type RetainSessionRoot = (id: string) => () => void;
const SidebarDisclosureExpanded = createContext(true);
const SidebarListVisibilityContext = createContext(true);
const noSessionPath: readonly ConversationSummary[] = [];
const noAncestorContinuations: readonly DrawerBranchAncestor[] = [];
const statusLabelKeys = {
  running: 'session.status.running',
  'awaiting-approval': 'session.status.awaitingApproval',
  'awaiting-input': 'chat.question.waiting',
  failed: 'session.status.failed',
  unread: 'session.status.completed',
} as const satisfies Record<ConversationListStatus, string>;

export type ConversationDestination =
  | { kind: 'agent'; agent: AgentSummary }
  | { kind: 'session'; session: ConversationSummary };

type SelectDestination = (destination: ConversationDestination) => void;

/** The sidebar's grouped catalog with destination callbacks instead of drawer management. */
export function ConversationDestinationList({ onSelect }: { onSelect: SelectDestination }) {
  return <SidebarAgentGroups onSelect={onSelect} showLoading />;
}

/** One catalog presentation for every conversation source. */
export const SidebarConversationList = memo(function SidebarConversationList({
  mode,
  showLoading,
  registerEndReachedHandler,
  header,
  renderViewport,
}: {
  mode: 'agents' | 'sessions';
  showLoading: boolean;
  registerEndReachedHandler: RegisterEndReached;
  header?: ReactNode;
  renderViewport?: RenderDrawerViewport;
}) {
  const source = useConversationSource();
  const { availability } = useConversationSourceState();
  const router = useRouter();
  const connectionId = source.ref.kind === 'desktop' ? source.ref.connectionId : undefined;
  const onRepair = useCallback(() => router.push('/settings/device-connections'), [router]);
  const catalogHeader = useMemo(
    () => (
      <>
        {header}
        {source.ref.kind !== 'team' ? (
          connectionId ? (
            <SidebarDesktopConversationStatus
              availability={availability}
              connectionId={connectionId}
              onRepair={onRepair}
            />
          ) : (
            <ConversationStatus
              availability={availability}
              placement="drawer"
              onRepair={onRepair}
            />
          )
        ) : null}
      </>
    ),
    [availability, connectionId, header, onRepair, source.ref.kind],
  );
  const sessions =
    mode === 'sessions' ? (
      <SidebarCurrentSessionList
        key={source.scope}
        showLoading={showLoading}
        registerEndReachedHandler={registerEndReachedHandler}
        header={renderViewport ? catalogHeader : undefined}
        renderViewport={renderViewport}
      />
    ) : null;
  if (sessions && renderViewport) return sessions;

  const content = (
    <>
      {catalogHeader}
      {sessions ?? <SidebarAgentGroups key={source.scope} showLoading={showLoading} />}
    </>
  );
  return renderViewport ? renderViewport(content) : content;
});

function SidebarDesktopConversationStatus({
  availability,
  connectionId,
  onRepair,
}: {
  availability: ReturnType<typeof useConversationSourceState>['availability'];
  connectionId: string;
  onRepair: () => void;
}) {
  const router = useRouter();
  const desktopConnections = useBackendModule('desktopConnections');
  return (
    <ConversationStatus
      availability={availability}
      placement="drawer"
      onRepair={onRepair}
      onReconnect={() => void desktopConnections.reconnect(connectionId)}
      onOpenDeviceSettings={() => router.push(destinations.device({ connectionId }))}
    />
  );
}

function SidebarAgentGroups({
  onSelect,
  showLoading,
}: {
  onSelect?: SelectDestination;
  showLoading: boolean;
}) {
  const { t } = useI18n();
  const query = useConversationAgents();
  const teamOverlay = useOptionalTeamCatalogOverlay();
  const teamSource = teamOverlay?.source;
  const teamAgents = teamOverlay?.agents;
  const notice =
    !onSelect && teamOverlay?.isAgentsError ? (
      <TeamCatalogErrorNotice onRetry={teamOverlay.refetchAgents} />
    ) : null;
  const items = useMemo(
    () => (!onSelect && teamAgents ? mergeCatalogAgents(query.items, teamAgents) : query.items),
    [onSelect, query.items, teamAgents],
  );
  if (query.isPending && !items.length)
    return (
      <>
        {showLoading && query.isLoading ? (
          <Drawer.Inset role="loading">
            <ContentState.Loading title={t('agent.list.loading')} />
          </Drawer.Inset>
        ) : null}
        {notice}
      </>
    );
  if (query.isError && !query.data && !items.length)
    return (
      <>
        <Drawer.Inset role="state">
          <ContentState.Error
            title={t('agent.list.loadFailed')}
            primaryAction={{ children: t('common.retry'), onPress: () => void query.refetch() }}
          />
        </Drawer.Inset>
        {notice}
      </>
    );
  if (query.isSuccess && !items.length)
    return (
      <>
        <Drawer.Inset role="state">
          <ContentState.Empty description={t('agent.list.emptyTitle')} />
        </Drawer.Inset>
        {notice}
      </>
    );
  return (
    <ContentStack gap="compact">
      {!onSelect && query.isCachedCatalog && query.items.length > 0 ? (
        <Drawer.Caption role="notice">{t('remoteAgent.cachedCatalog')}</Drawer.Caption>
      ) : null}
      {items.map((agent) => {
        const key = `${agent.source?.kind ?? 'local'}:${agent.id}`;
        const group = (
          <SidebarAgentGroup
            key={key}
            agent={agent}
            onSelect={onSelect}
            showLoading={showLoading}
          />
        );
        return agent.source?.kind === 'team' && teamSource ? (
          <ConversationSourceScope key={key} value={teamSource}>
            {group}
          </ConversationSourceScope>
        ) : (
          group
        );
      })}
      {query.isError ? (
        <Drawer.Inset>
          <LoadMore label={t('common.retry')} onPress={() => void query.refetch()} />
        </Drawer.Inset>
      ) : query.hasNextPage ? (
        <Drawer.Inset>
          <LoadMore
            disabled={query.isFetchingNextPage}
            onPress={() => void query.fetchNextPage()}
          />
        </Drawer.Inset>
      ) : null}
      {notice}
    </ContentStack>
  );
}

/** Every group starts collapsed; only the user's toggle expands one. */
const SidebarAgentGroup = memo(function SidebarAgentGroup({
  agent,
  onSelect,
  showLoading,
}: {
  agent: AgentSummary;
  onSelect?: SelectDestination;
  showLoading: boolean;
}) {
  const { t } = useI18n();
  const setBranchTransition = useDrawerBranchTransition();
  const [expanded, setExpanded] = useState(false);
  const status = useConversationAgentStatus(agent.ref, !expanded);
  const toggle = useCallback(() => {
    startTransition(() => setExpanded((value) => !value));
  }, []);
  const leadingAvatar = useMemo(
    () => (
      <SidebarAgentLeadingAvatar
        avatar={agent.avatar}
        avatarUri={agent.avatarUri}
        emoji={agent.emoji}
        name={agent.name}
        remoteAvatar={agent.remoteAvatar}
      />
    ),
    [agent.avatar, agent.avatarUri, agent.emoji, agent.name, agent.remoteAvatar],
  );
  const disclosure = useMemo(() => <DisclosureChevron expanded={expanded} />, [expanded]);
  return (
    <ContentStack testID={`sidebar-agent-group-${agent.id}`}>
      <Drawer.Inset>
        {onSelect ? (
          <Inline>
            <ContentStack size="remaining">
              <Drawer.Button
                accessibilityRole="button"
                accessibilityLabel={t('conversation.destination.new', { name: agent.name })}
                accessibilityValue={
                  status
                    ? { text: t('session.status.group', { status: t(statusLabelKeys[status]) }) }
                    : undefined
                }
                onPress={() => onSelect({ kind: 'agent', agent })}
                testID={`share-agent-${agent.id}`}
              >
                {({ pressed }) => (
                  <SidebarAgentRowContent
                    agent={agent}
                    leading={leadingAvatar}
                    pressed={pressed}
                    status={status}
                  />
                )}
              </Drawer.Button>
            </ContentStack>
            <Drawer.Button
              accessibilityRole="button"
              accessibilityLabel={t(
                expanded ? 'conversation.destination.collapse' : 'conversation.destination.expand',
                { name: agent.name },
              )}
              accessibilityState={{ expanded }}
              onPress={toggle}
              variant="group"
              testID={`share-agent-expand-${agent.id}`}
            >
              {disclosure}
            </Drawer.Button>
          </Inline>
        ) : (
          <Drawer.Button
            accessibilityRole="button"
            accessibilityLabel={
              agent.source?.kind === 'team'
                ? `${agent.name}, ${t('teamAgent.cloudExecution')}`
                : agent.name
            }
            accessibilityValue={
              status
                ? { text: t('session.status.group', { status: t(statusLabelKeys[status]) }) }
                : undefined
            }
            accessibilityState={{ expanded }}
            testID={`sidebar-agent-${agent.id}`}
            onPress={toggle}
          >
            {({ pressed }) => (
              <SidebarAgentRowContent
                agent={agent}
                leading={leadingAvatar}
                pressed={pressed}
                status={status}
              >
                {/* The 12pt row inset plus half this slot matches a 44pt branch target's center. */}
                <Drawer.Inset role="trailing">{disclosure}</Drawer.Inset>
              </SidebarAgentRowContent>
            )}
          </Drawer.Button>
        )}
      </Drawer.Inset>
      <SidebarDisclosureExpanded value={expanded}>
        <DisclosureContent onAnimatingChange={setBranchTransition}>
          {expanded ? (
            <>
              {!onSelect ? (
                <Drawer.Inset>
                  <SidebarAgentNewChatItem agent={agent} />
                </Drawer.Inset>
              ) : null}
              <SidebarSessions
                agentRef={agent.ref}
                agentId={agent.id}
                onSelect={onSelect}
                showLoading={showLoading}
              />
            </>
          ) : null}
        </DisclosureContent>
      </SidebarDisclosureExpanded>
    </ContentStack>
  );
});

const SidebarAgentLeadingAvatar = memo(function SidebarAgentLeadingAvatar({
  avatar,
  avatarUri,
  emoji,
  name,
  remoteAvatar,
}: Pick<AgentSummary, 'avatar' | 'avatarUri' | 'emoji' | 'name' | 'remoteAvatar'>) {
  const { catalog } = useConversationSource();
  const remoteAvatarUri = useRemoteAgentAvatarUri(remoteAvatar, catalog);
  return (
    <Drawer.IconSlot>
      <AgentAvatar
        name={name}
        accessibilityLabel={name}
        avatar={avatar}
        emoji={emoji}
        uri={remoteAvatarUri ?? avatarUri}
        size={drawerMetrics.leadingSize}
      />
    </Drawer.IconSlot>
  );
});

function SidebarAgentNewChatItem({ agent }: { agent: AgentSummary }) {
  const { t } = useI18n();
  const source = useConversationSource();
  const { startNewConversation } = useSidebarActions('Sidebar agent new chat');
  const disabled = useSidebarSelectionSnapshot((state) => state.isSelecting || state.isDeleting);

  return (
    <Drawer.Action
      accessibilityLabel={t('conversation.destination.new', { name: agent.name })}
      disabled={disabled}
      label={t('session.list.newSession')}
      leading={<Drawer.IconSlot />}
      onPress={() => startNewConversation({ source: source.ref, agentId: agent.id })}
      testID={`sidebar-agent-new-chat-${agent.id}`}
    />
  );
}

function SidebarAgentRowContent({
  agent,
  children,
  leading,
  pressed,
  status,
}: {
  agent: AgentSummary;
  children?: ReactNode;
  leading: ReactNode;
  pressed: boolean;
  status?: ConversationListStatus;
}) {
  const isCloud = agent.source?.kind === 'team';
  return (
    <Drawer.Row pressed={pressed} leading={leading}>
      <Inline gap="snug" size="remaining">
        <Drawer.Label>{agent.name}</Drawer.Label>
        {isCloud ? <CloudMark /> : null}
      </Inline>
      {status ? <SidebarSessionStatus status={status} /> : null}
      {children}
    </Drawer.Row>
  );
}

type SidebarSessionsProps = {
  agentRef?: AgentRef;
  agentId?: string;
  onSelect?: SelectDestination;
  registerEndReachedHandler?: RegisterEndReached;
  showLoading: boolean;
  header?: ReactNode;
  renderViewport?: RenderDrawerViewport;
};

function SidebarSessions(props: SidebarSessionsProps) {
  return props.onSelect ? (
    <SidebarSessionList {...props} />
  ) : (
    <SidebarCurrentSessionList {...props} />
  );
}

/** Drawer visibility and automatic path expansion stay out of the destination picker. */
function SidebarCurrentSessionList(props: SidebarSessionsProps) {
  const source = useConversationSource();
  const chatSource = useOptionalChatSource();
  const { sessionId: liveSelectedSessionId } = useConversationTarget(source.ref);
  const [isSessionTreeEnabled] = usePreference('ui.sidebar.session_tree_enabled');
  const visible = useSidebarPresence() !== 'closed';
  // Hold the last visible selection while the drawer is closed so tab switches do not churn the hidden list.
  const [retainedSelectedSessionId, setRetainedSelectedSessionId] = useState(liveSelectedSessionId);
  if (visible && retainedSelectedSessionId !== liveSelectedSessionId) {
    setRetainedSelectedSessionId(liveSelectedSessionId);
  }
  const selectedSessionId = visible ? liveSelectedSessionId : retainedSelectedSessionId;
  const path = useConversationSessionPath(
    isSessionTreeEnabled ? selectedSessionId : undefined,
    visible,
  );
  return (
    <SidebarListVisibilityContext value={visible}>
      <SidebarSessionList
        key={isSessionTreeEnabled ? 'tree' : 'flat'}
        {...props}
        activeChatSource={chatSource?.source}
        activePath={isSessionTreeEnabled ? path.items : noSessionPath}
        openRemote={chatSource?.openRemote}
        openTeam={chatSource?.openTeam}
        selectedSessionId={selectedSessionId}
        sessionsEnabled={source.ref.kind === 'local' ? true : visible}
        isSessionTreeEnabled={isSessionTreeEnabled}
      />
    </SidebarListVisibilityContext>
  );
}

function includePathSession(
  sessions: readonly ConversationSummary[],
  session?: ConversationSummary,
) {
  return session && !sessions.some((item) => item.ref.sessionId === session.ref.sessionId)
    ? [...sessions, session]
    : sessions;
}

const SidebarSessionList = memo(function SidebarSessionList({
  agentRef,
  agentId,
  activeChatSource,
  activePath = noSessionPath,
  openRemote,
  openTeam,
  selectedSessionId,
  sessionsEnabled = true,
  isSessionTreeEnabled = true,
  onSelect,
  registerEndReachedHandler,
  showLoading,
  header,
  renderViewport,
}: {
  activeChatSource?: 'local' | 'remote' | 'team';
  activePath?: readonly ConversationSummary[];
  openRemote?: (target: RemoteChatTarget) => void;
  openTeam?: (target: TeamChatTarget) => void;
  selectedSessionId?: string;
  sessionsEnabled?: boolean;
  isSessionTreeEnabled?: boolean;
} & SidebarSessionsProps) {
  const { t } = useI18n();
  const refreshBranchLayout = useDrawerBranchLayoutRefresh();
  const source = useConversationSource();
  const teamOverlay = useOptionalTeamCatalogOverlay();
  const overlay = !agentRef && !onSelect ? teamOverlay : null;
  const overlaySource = overlay?.source;
  const overlaySessions = overlay?.sessions;
  const overlaySelectedSessionId = overlay?.selectedSessionId;
  const groupExpanded = use(SidebarDisclosureExpanded);
  const queryEnabled = groupExpanded && sessionsEnabled;
  const query = useConversationSessions(agentRef, queryEnabled, {
    includeBranches: !isSessionTreeEnabled,
  });
  const [showAll, setShowAll] = useState(false);
  const [limit, setLimit] = useState<number>(() =>
    agentRef ? appSidebar.agentSessionLimit : appSidebar.recentSessionLimit,
  );
  const [wasLoading, setWasLoading] = useState(false);
  if (query.isLoading && !wasLoading) setWasLoading(true);
  else if (!query.isPending && wasLoading) setWasLoading(false);
  const leading = useMemo(() => (agentRef ? <Drawer.IconSlot /> : undefined), [agentRef]);
  const { hasNextPage, isEnabled, isFetching, isFetchingNextPage, fetchNextPage, isError } = query;
  const canPaginate = queryEnabled && isEnabled !== false;
  const pendingFetchNextPageRef = useRef(false);
  const sessions = useMemo(
    () => (overlaySessions ? mergeCatalogSessions(query.items, overlaySessions) : query.items),
    [overlaySessions, query.items],
  );
  const root = activePath[0];
  const includedRoot =
    isSessionTreeEnabled && (!agentRef || root?.agentId === agentId) ? root : undefined;
  const shownSessions = useMemo(
    () => includePathSession(sessions.slice(0, limit), includedRoot),
    [includedRoot, limit, sessions],
  );
  const hasUnshownSessions = useMemo(() => {
    if (sessions.length <= limit) return false;
    const hiddenCount = sessions.length - limit;
    if (hiddenCount > 1 || !includedRoot) return true;
    const lastLoaded = sessions[limit];
    return !lastLoaded || sidebarSessionKey(lastLoaded) !== sidebarSessionKey(includedRoot);
  }, [includedRoot, limit, sessions]);
  const [retainedRoots, setRetainedRoots] = useState<ReadonlyMap<string, number>>(() => new Map());
  const retainSessionRoot = useCallback<RetainSessionRoot>((id) => {
    const changeCount = (by: number) => {
      setRetainedRoots((current) => {
        const next = new Map(current);
        const count = (next.get(id) ?? 0) + by;
        if (count > 0) next.set(id, count);
        else next.delete(id);
        return next;
      });
    };
    changeCount(1);
    return () => changeCount(-1);
  }, []);
  const retainRoot = renderViewport ? retainSessionRoot : undefined;
  // Expanded families and in-flight exports keep their owners even outside the viewport.
  const alwaysRender = useMemo(() => {
    const keys = new Set(retainedRoots.keys());
    if (includedRoot) keys.add(sidebarSessionKey(includedRoot));
    return { keys: [...keys] };
  }, [includedRoot, retainedRoots]);
  const canShowBranches = isSessionTreeEnabled && Boolean(source.catalog.listSessionChildren);
  const renderSession = useCallback(
    (session: ConversationSummary) => {
      const id = session.ref.sessionId;
      const itemKey = sidebarSessionKey(session);
      if (canShowBranches && session.hasChildren && session.ref.source.kind !== 'team')
        return (
          <SidebarSessionTreeNode
            key={itemKey}
            session={session}
            leading={leading}
            onSelect={onSelect}
            activeChatSource={activeChatSource}
            activePath={activePath}
            openRemote={openRemote}
            openTeam={openTeam}
            selectedSessionId={selectedSessionId}
            retainRoot={retainRoot}
          />
        );
      if (onSelect)
        return (
          <DestinationSessionRow
            key={itemKey}
            leading={leading}
            onSelect={onSelect}
            session={session}
          />
        );
      if (overlaySource && session.ref.source.kind === 'team' && source.ref.kind !== 'team')
        return (
          <ConversationSourceScope key={itemKey} value={overlaySource}>
            <SidebarSessionRow
              animateLayout={!isSessionTreeEnabled}
              session={session}
              selectionKey={JSON.stringify([overlaySource.scope, id])}
              leading={leading}
              selected={id === overlaySelectedSessionId}
              activeChatSource={activeChatSource}
              openRemote={openRemote}
              openTeam={openTeam}
              retainRoot={retainRoot}
            />
          </ConversationSourceScope>
        );
      return (
        <SidebarSessionRow
          key={itemKey}
          animateLayout={!isSessionTreeEnabled}
          session={session}
          selectionKey={JSON.stringify([source.scope, id])}
          leading={leading}
          selected={id === selectedSessionId}
          activeChatSource={activeChatSource}
          openRemote={openRemote}
          openTeam={openTeam}
          retainRoot={retainRoot}
        />
      );
    },
    [
      activeChatSource,
      activePath,
      canShowBranches,
      isSessionTreeEnabled,
      leading,
      onSelect,
      openRemote,
      openTeam,
      overlaySelectedSessionId,
      overlaySource,
      retainRoot,
      selectedSessionId,
      source.ref.kind,
      source.scope,
    ],
  );
  const renderItem = useCallback(
    ({ item }: LegendListRenderItemProps<ConversationSummary>) => (
      <Drawer.Inset>{renderSession(item)}</Drawer.Inset>
    ),
    [renderSession],
  );
  const extraData = useMemo(
    () => ({
      activeChatSource,
      activePath,
      canShowBranches,
      openRemote,
      openTeam,
      overlaySelectedSessionId,
      overlaySource,
      selectedSessionId,
    }),
    [
      activeChatSource,
      activePath,
      canShowBranches,
      openRemote,
      openTeam,
      overlaySelectedSessionId,
      overlaySource,
      selectedSessionId,
    ],
  );
  const selectableSessions = useMemo(
    () => shownSessions.filter((session) => session.ref.source.kind === 'local'),
    [shownSessions],
  );
  const loadMore = useCallback(() => {
    if (!canPaginate || isFetchingNextPage || isError || (!hasUnshownSessions && !hasNextPage)) {
      return;
    }
    const next = limit + appSidebar.recentSessionLimit;
    setShowAll(true);
    setLimit(next);
    if (next > query.items.length && hasNextPage) {
      if (isFetching) pendingFetchNextPageRef.current = true;
      else void fetchNextPage({ cancelRefetch: false });
    }
  }, [
    canPaginate,
    fetchNextPage,
    hasNextPage,
    hasUnshownSessions,
    isFetching,
    isFetchingNextPage,
    isError,
    limit,
    query.items.length,
  ]);
  useEffect(() => {
    if (!pendingFetchNextPageRef.current) return;
    if (!canPaginate || isError || !hasNextPage || limit <= query.items.length) {
      pendingFetchNextPageRef.current = false;
      return;
    }
    if (isFetching) return;
    pendingFetchNextPageRef.current = false;
    void fetchNextPage({ cancelRefetch: false });
  }, [canPaginate, fetchNextPage, hasNextPage, isError, isFetching, limit, query.items.length]);
  useEffect(() => {
    registerEndReachedHandler?.(showAll ? loadMore : undefined);
    return () => registerEndReachedHandler?.();
  }, [loadMore, registerEndReachedHandler, showAll]);
  const renderState = (content: ReactNode) =>
    renderViewport
      ? renderViewport(
          <>
            {header}
            {content}
          </>,
        )
      : content;

  if (query.isPending && !sessions.length)
    return renderState(
      showLoading && (query.isLoading || (!groupExpanded && wasLoading)) ? (
        agentRef && source.ref.kind === 'local' ? (
          <DelayedSidebarLoading title={t('session.list.loading')} />
        ) : (
          <Drawer.Inset role="loading">
            <ContentState.Loading title={t('session.list.loading')} />
          </Drawer.Inset>
        )
      ) : null,
    );
  if (query.isError && !query.data && !sessions.length)
    return renderState(
      <Drawer.Inset role="state">
        <ContentState.Error
          title={t('session.list.loadFailed')}
          primaryAction={{ children: t('common.retry'), onPress: () => void query.refetch() }}
        />
      </Drawer.Inset>,
    );
  if (query.isSuccess && !shownSessions.length)
    return agentRef && !onSelect
      ? null
      : renderState(
          <Drawer.Inset role="state">
            <ContentState.Empty description={t('session.list.empty')} />
          </Drawer.Inset>,
        );

  const listHeader = (
    <>
      {!agentRef && !onSelect && query.isCachedCatalog && query.items.length > 0 ? (
        <Drawer.Caption role="hint">{t('remoteAgent.cachedCatalog')}</Drawer.Caption>
      ) : null}
      {onSelect ? null : (
        <SidebarSessionSelectionRegistration
          agentRef={agentRef}
          sessions={selectableSessions}
          limit={selectableSessions.length}
        />
      )}
    </>
  );
  const footer = (
    <>
      {query.isError ? (
        <LoadMore
          leading={leading}
          label={t('common.retry')}
          onPress={() => void query.refetch()}
        />
      ) : (!showAll || !registerEndReachedHandler) && (hasUnshownSessions || hasNextPage) ? (
        <LoadMore
          onPress={loadMore}
          testID="sidebar-sessions-view-all"
          disabled={isFetchingNextPage}
          leading={leading}
          label={registerEndReachedHandler ? t('session.list.viewAll') : undefined}
        />
      ) : null}
      {showAll && isFetchingNextPage ? (
        <Drawer.Row leading={leading}>
          <Typography.Description fit="remaining">
            {t('session.list.loading')}
          </Typography.Description>
        </Drawer.Row>
      ) : null}
    </>
  );
  if (renderViewport) {
    return renderViewport(
      <>
        {header}
        <Drawer.Inset>{listHeader}</Drawer.Inset>
      </>,
      {
        alwaysRender,
        data: shownSessions,
        extraData,
        keyExtractor: sidebarSessionKey,
        renderItem,
        ListFooterComponent: <Drawer.Inset>{footer}</Drawer.Inset>,
      },
    );
  }
  return (
    <Drawer.Inset onLayout={refreshBranchLayout}>
      {listHeader}
      {shownSessions.map(renderSession)}
      {footer}
    </Drawer.Inset>
  );
});

function sidebarSessionKey(session: ConversationSummary) {
  return `${session.ref.source.kind}:${session.ref.sessionId}`;
}

type SidebarSessionTreeNodeProps = {
  session: ConversationSummary;
  leading?: ReactNode;
  onSelect?: SelectDestination;
  depth?: number;
  ancestorContinuations?: readonly DrawerBranchAncestor[];
  hasFollowingSibling?: boolean;
  activeChatSource?: 'local' | 'remote' | 'team';
  activePath: readonly ConversationSummary[];
  openRemote?: (target: RemoteChatTarget) => void;
  openTeam?: (target: TeamChatTarget) => void;
  selectedSessionId?: string;
  retainRoot?: RetainSessionRoot;
};

const SidebarSessionTreeNode = memo(function SidebarSessionTreeNode({
  session,
  leading,
  onSelect,
  depth = 0,
  ancestorContinuations = noAncestorContinuations,
  hasFollowingSibling = false,
  activeChatSource,
  activePath,
  openRemote,
  openTeam,
  selectedSessionId,
  retainRoot,
}: SidebarSessionTreeNodeProps) {
  const source = useConversationSource();
  const isAncestorExpanded = use(SidebarDisclosureExpanded);
  const listVisible = use(SidebarListVisibilityContext);
  const visible = onSelect ? true : listVisible;
  const setBranchTransition = useDrawerBranchTransition();
  const canExpand = Boolean(session.hasChildren && source.catalog.listSessionChildren);
  const selectedId = activePath.at(-1)?.ref.sessionId;
  const onSelectedPath = activePath.some((item) => item.ref.sessionId === session.ref.sessionId);
  const id = session.ref.sessionId;
  const sessionKey = sidebarSessionKey(session);
  const isOnActiveAncestorPath = onSelectedPath && selectedId !== id;
  const expansionTarget = visible && isOnActiveAncestorPath ? selectedId : undefined;
  const [disclosure, setDisclosure] = useState(() => ({
    target: expansionTarget,
    manualExpanded: false,
    autoExpanded: Boolean(expansionTarget),
  }));
  if (
    disclosure.target !== expansionTarget ||
    (!isOnActiveAncestorPath && disclosure.autoExpanded)
  ) {
    setDisclosure({
      ...disclosure,
      target: expansionTarget,
      autoExpanded: isOnActiveAncestorPath && (Boolean(expansionTarget) || disclosure.autoExpanded),
    });
  }
  const expanded = canExpand && (disclosure.manualExpanded || disclosure.autoExpanded);
  useEffect(
    () => (expanded ? retainRoot?.(sessionKey) : undefined),
    [expanded, retainRoot, sessionKey],
  );
  const position: DrawerBranchPosition = {
    kind: 'item',
    depth,
    ancestorContinuations,
    hasFollowingSibling,
    expanded,
    onSelectedPath,
  };
  const branch: DrawerBranchAction | undefined = canExpand
    ? {
        expanded,
        toggle: () =>
          setDisclosure((value) => ({
            ...value,
            manualExpanded: !(value.manualExpanded || value.autoExpanded),
            autoExpanded: false,
          })),
      }
    : undefined;
  const descendants = canExpand ? (
    <SidebarDisclosureExpanded value={isAncestorExpanded && expanded}>
      <DisclosureContent animateOnMount={false} onAnimatingChange={setBranchTransition}>
        {expanded ? (
          <SidebarSessionChildren
            parent={session}
            leading={leading}
            onSelect={onSelect}
            depth={depth + 1}
            ancestorContinuations={
              depth === 0
                ? noAncestorContinuations
                : [...ancestorContinuations, { continues: hasFollowingSibling }]
            }
            activeChatSource={activeChatSource}
            activePath={activePath}
            openRemote={openRemote}
            openTeam={openTeam}
            selectedSessionId={selectedSessionId}
          />
        ) : null}
      </DisclosureContent>
    </SidebarDisclosureExpanded>
  ) : null;
  return onSelect ? (
    <DestinationSessionRow
      session={session}
      leading={leading}
      onSelect={onSelect}
      position={position}
      branch={branch}
    >
      {descendants}
    </DestinationSessionRow>
  ) : (
    <SidebarSessionRow
      session={session}
      leading={leading}
      selectionKey={JSON.stringify([source.scope, session.ref.sessionId])}
      selected={id === selectedSessionId}
      activeChatSource={activeChatSource}
      openRemote={openRemote}
      openTeam={openTeam}
      retainRoot={retainRoot}
      position={position}
      branch={branch}
    >
      {descendants}
    </SidebarSessionRow>
  );
});

function SidebarSessionChildren({
  parent,
  leading,
  onSelect,
  depth,
  ancestorContinuations,
  activeChatSource,
  activePath,
  openRemote,
  openTeam,
  selectedSessionId,
}: Omit<SidebarSessionTreeNodeProps, 'session' | 'hasFollowingSibling' | 'retainRoot'> & {
  parent: ConversationSummary;
  depth: number;
  ancestorContinuations: readonly DrawerBranchAncestor[];
}) {
  const { t } = useI18n();
  const isDisclosureExpanded = use(SidebarDisclosureExpanded);
  const listVisible = use(SidebarListVisibilityContext);
  const visible = onSelect ? true : listVisible;
  const query = useConversationSessionChildren(parent.ref, visible && isDisclosureExpanded);
  const sessions = includePathSession(
    query.items,
    activePath.find((item) => item.forkedFromSessionId === parent.ref.sessionId),
  );
  const rowLeading = <Drawer.Indent leading={leading} depth={depth} />;
  const hasFooter = query.isError || query.hasNextPage || query.isLoading;
  const renderFooter = (
    renderCanvas: (content: ReactNode, options?: { pressed?: boolean }) => ReactNode,
  ) =>
    query.isError ? (
      <LoadMore
        leading={rowLeading}
        label={t('common.retry')}
        onPress={() => void query.refetch()}
        renderCanvas={renderCanvas}
      />
    ) : query.hasNextPage ? (
      <LoadMore
        leading={rowLeading}
        disabled={query.isFetchingNextPage}
        onPress={() => void query.fetchNextPage()}
        renderCanvas={renderCanvas}
      />
    ) : query.isLoading ? (
      renderCanvas(
        <Drawer.Row leading={rowLeading}>
          <Typography.Description fit="remaining" numberOfLines={1}>
            {t('session.list.loading')}
          </Typography.Description>
        </Drawer.Row>,
      )
    ) : null;
  return (
    <>
      {onSelect ? null : (
        <SidebarSessionSelectionRegistration
          listKey={`children:${parent.ref.sessionId}`}
          sessions={sessions}
          limit={sessions.length}
        />
      )}
      {sessions.map((session, index) => (
        <SidebarSessionTreeNode
          key={session.ref.sessionId}
          session={session}
          leading={leading}
          onSelect={onSelect}
          depth={depth}
          ancestorContinuations={ancestorContinuations}
          hasFollowingSibling={index < sessions.length - 1 || hasFooter}
          activeChatSource={activeChatSource}
          activePath={activePath}
          openRemote={openRemote}
          openTeam={openTeam}
          selectedSessionId={selectedSessionId}
        />
      ))}
      {hasFooter ? (
        <Drawer.Branch
          position={{ kind: 'continuation', depth, ancestorContinuations }}
          leading={leading}
        >
          {(renderCanvas) => (
            <Drawer.Inset role="content">{renderFooter(renderCanvas)}</Drawer.Inset>
          )}
        </Drawer.Branch>
      ) : null}
    </>
  );
}

/** Drawer management stays out of the destination picker. */
function SidebarSessionSelectionRegistration({
  agentRef,
  listKey,
  limit,
  sessions,
}: {
  agentRef?: AgentRef;
  listKey?: string;
  limit: number;
  sessions: readonly ConversationSummary[];
}) {
  const source = useConversationSource();
  const { registerList } = useSidebarSelection();
  const key = `${source.scope}:${listKey ?? agentRef ?? ''}`;
  const groupExpanded = use(SidebarDisclosureExpanded);
  const unregister = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!groupExpanded) return;
    unregister.current = registerList(key, source, sessions.slice(0, limit));
  }, [groupExpanded, key, limit, registerList, sessions, source]);
  // Content updates retain selected survivors; only the registration owner unregisters its list.
  useEffect(
    () => (groupExpanded ? () => unregister.current?.() : undefined),
    [groupExpanded, key, registerList],
  );
  return null;
}

function DestinationSessionRow({
  leading,
  onSelect,
  session,
  position,
  branch,
  children,
}: {
  leading?: ReactNode;
  onSelect: SelectDestination;
  session: ConversationSummary;
  position?: DrawerBranchPosition;
  branch?: DrawerBranchAction;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const { status } = useConversationPreview(session.ref, {
    includeDescendants: branch?.expanded === false,
  });
  return (
    <>
      <Drawer.Branch
        position={position}
        leading={leading}
        disclosure={
          branch ? (
            <SidebarSessionBranchToggle
              action={branch}
              title={session.title}
              sessionId={session.ref.sessionId}
            />
          ) : undefined
        }
      >
        {(renderCanvas) => (
          <Drawer.Inset role="content">
            <Drawer.Button
              accessibilityLabel={session.title || t('session.list.untitled')}
              accessibilityValue={
                status
                  ? {
                      text:
                        branch?.expanded === false
                          ? t('session.status.group', { status: t(statusLabelKeys[status]) })
                          : t(statusLabelKeys[status]),
                    }
                  : undefined
              }
              accessibilityRole="button"
              onPress={() => onSelect({ kind: 'session', session })}
              testID={`share-session-${session.ref.sessionId}`}
            >
              {({ pressed }) =>
                renderCanvas(
                  <Drawer.Row
                    flushEnd={Boolean(branch)}
                    leading={
                      position ? (
                        <Drawer.Indent leading={leading} depth={position.depth} />
                      ) : (
                        leading
                      )
                    }
                    pressed={position ? false : pressed}
                  >
                    <SidebarSessionContent
                      title={session.title || t('session.list.untitled')}
                      status={status}
                    />
                  </Drawer.Row>,
                  position ? { pressed } : undefined,
                )
              }
            </Drawer.Button>
          </Drawer.Inset>
        )}
      </Drawer.Branch>
      {children}
    </>
  );
}

function DelayedSidebarLoading({ title }: { title: string }) {
  const visible = useLoadingFeedback(title);
  if (!visible) return null;
  return (
    <Drawer.Inset role="loading">
      <ContentState.Loading title={title} />
    </Drawer.Inset>
  );
}

// A collapsed disclosure already runs the exit for its retained rows.
function SidebarDisclosureBranch(props: Omit<ComponentProps<typeof Drawer.Branch>, 'fadeOnExit'>) {
  const isDisclosureExpanded = use(SidebarDisclosureExpanded);
  return <Drawer.Branch {...props} fadeOnExit={isDisclosureExpanded} />;
}

function SidebarSelectionCell({ disabled, selected }: { disabled: boolean; selected: boolean }) {
  const isDisclosureExpanded = use(SidebarDisclosureExpanded);
  return (
    <Drawer.Selection fadeOnExit={isDisclosureExpanded}>
      <SelectionIndicator disabled={disabled} selected={selected} />
    </Drawer.Selection>
  );
}

const renderIdentityCanvas = (content: ReactNode) => content;

const SidebarSessionRow = memo(function SidebarSessionRow({
  animateLayout = false,
  session,
  selectionKey,
  leading,
  selected,
  activeChatSource,
  openRemote,
  openTeam,
  position,
  branch,
  children,
  retainRoot,
}: {
  animateLayout?: boolean;
  session: ConversationSummary;
  selectionKey: string;
  leading?: ReactNode;
  selected: boolean;
  activeChatSource?: 'local' | 'remote' | 'team';
  openRemote?: (target: RemoteChatTarget) => void;
  openTeam?: (target: TeamChatTarget) => void;
  position?: DrawerBranchPosition;
  branch?: DrawerBranchAction;
  children?: ReactNode;
  retainRoot?: RetainSessionRoot;
}) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const source = useConversationSource();
  const { navigateToSession } = useSidebarActions('Sidebar session');
  const href = conversationHref(session.ref);
  const { rename, remove, pin, setCompleted, status } = useConversationPreview(session.ref, {
    includeDescendants: branch?.expanded === false,
  });
  const { exportConversation, isExporting, canExport } = useExportConversation(session.ref);
  const sessionKey = sidebarSessionKey(session);
  useEffect(
    () => (isExporting ? retainRoot?.(sessionKey) : undefined),
    [isExporting, retainRoot, sessionKey],
  );
  const selection = useSidebarSelection();
  const selectionFlags = useSidebarSelectionSnapshot(
    (state) =>
      (state.isSelecting ? 1 : 0) |
      (state.isDeleting ? 2 : 0) |
      (state.selectedIds.has(selectionKey) ? 4 : 0) |
      (state.deletedIds.has(selectionKey) ? 8 : 0),
  );
  const isSelecting = (selectionFlags & 1) !== 0;
  const isDeleting = (selectionFlags & 2) !== 0;
  const checked = (selectionFlags & 4) !== 0;
  const deleted = (selectionFlags & 8) !== 0;
  if (deleted) return null;
  const isCloud = session.ref.source.kind === 'team';
  const replace = activeChatSource
    ? (source.ref.kind === 'team') !== (activeChatSource === 'team')
    : false;
  const baseLabel = session.title || t('session.list.untitled');
  const accessibilityLabel = isCloud ? `${baseLabel}, ${t('teamAgent.cloudExecution')}` : baseLabel;
  const menu: ContextMenuLinkItem[] = [];
  if (rename)
    menu.push({
      id: 'rename',
      label: t('common.rename'),
      disabled: rename.availability.state !== 'enabled',
      onPress: () => {
        alert.prompt({
          title: t('session.renameTitle'),
          confirmLabel: t('common.save'),
          input: {
            accessibilityLabel: t('session.renameTitle'),
            autoFocus: true,
            initialValue: session.title,
            maxLength: 255,
            placeholder: t('session.rename.placeholder'),
          },
          onConfirm: (title) => {
            const trimmed = title.trim();
            if (!trimmed || trimmed === session.title) return;
            void rename
              .execute({ title: trimmed })
              .then((result) => {
                if (result.state !== 'applied')
                  toast.show({ label: t('session.rename.failed'), variant: 'danger' });
              })
              .catch(() => toast.show({ label: t('session.rename.failed'), variant: 'danger' }));
          },
        });
      },
    });
  if (pin)
    menu.push({
      id: 'pin',
      label: t(session.pinned ? 'remoteAgent.session.unpin' : 'remoteAgent.session.pin'),
      disabled: pin.availability.state !== 'enabled',
      onPress: () => {
        void pin
          .execute({ pinned: !session.pinned })
          .then((result) => {
            if (result.state !== 'applied')
              toast.show({ label: t('remoteAgent.session.updateFailed'), variant: 'danger' });
          })
          .catch(() =>
            toast.show({ label: t('remoteAgent.session.updateFailed'), variant: 'danger' }),
          );
      },
    });
  if (setCompleted)
    menu.push({
      id: 'complete',
      label: t(
        session.completedAt
          ? 'remoteAgent.session.markActive'
          : 'remoteAgent.session.markCompleted',
      ),
      disabled: setCompleted.availability.state !== 'enabled',
      onPress: () => {
        void setCompleted
          .execute({ completed: !session.completedAt })
          .then((result) => {
            if (result.state !== 'applied')
              toast.show({ label: t('remoteAgent.session.updateFailed'), variant: 'danger' });
          })
          .catch(() =>
            toast.show({ label: t('remoteAgent.session.updateFailed'), variant: 'danger' }),
          );
      },
    });
  if (canExport)
    menu.push({
      id: 'export',
      label: t('session.export.action'),
      disabled: isDeleting || isExporting,
      onPress: () => void exportConversation(),
    });
  if (remove) {
    if (session.ref.source.kind === 'local')
      menu.push({
        id: 'select-multiple',
        label: t('session.selection.start'),
        disabled: isDeleting || remove.availability.state !== 'enabled',
        onPress: () => selection.enter(selectionKey),
      });
    menu.push({
      id: 'delete',
      destructive: true,
      label: t('common.delete'),
      disabled: remove.availability.state !== 'enabled',
      onPress: () => {
        const isLocal = session.ref.source.kind === 'local';
        const isDesktop = session.ref.source.kind === 'desktop';
        const isReplying = () =>
          (isLocal || isDesktop) &&
          isReplyingListStatus(source.catalog.previewSession?.(session.ref).status?.getSnapshot());
        if (isReplying()) {
          toast.show({ label: t('session.deleteBlockedWhileRunning'), variant: 'warning' });
          return;
        }
        alert.confirm({
          title: t('session.deleteTitle'),
          description: t(
            isLocal
              ? 'session.trashMessage'
              : isDesktop
                ? 'remoteAgent.session.deleteMessage'
                : 'session.deleteMessage',
          ),
          confirmLabel: t('common.delete'),
          role: 'destructive',
          onConfirm: () => {
            if (isReplying()) {
              toast.show({ label: t('session.deleteBlockedWhileRunning'), variant: 'warning' });
              return;
            }
            void remove
              .execute(undefined)
              .then((result) => {
                if (result.state !== 'applied') {
                  toast.show({ label: t('session.deleteFailed'), variant: 'danger' });
                } else if (
                  session.ref.source.kind === 'team' &&
                  selected &&
                  openTeam &&
                  session.agentId
                ) {
                  openTeam({
                    bindingId: session.ref.source.bindingId,
                    agentId: session.agentId,
                  });
                } else if (session.ref.source.kind === 'desktop' && selected && openRemote) {
                  openRemote({
                    connectionId: session.ref.source.connectionId,
                    ...(session.agentId ? { agentId: session.agentId } : {}),
                  });
                }
              })
              .catch(() => toast.show({ label: t('session.deleteFailed'), variant: 'danger' }));
          },
        });
      },
    });
  }
  const renderRow = (
    renderCanvas: (content: ReactNode, options?: { pressed?: boolean }) => ReactNode,
  ) => (
    <ContextMenu.Trigger
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={
        status
          ? {
              text:
                branch?.expanded === false
                  ? t('session.status.group', { status: t(statusLabelKeys[status]) })
                  : t(statusLabelKeys[status]),
            }
          : undefined
      }
      accessibilityRole={isSelecting ? 'checkbox' : 'link'}
      accessibilityState={
        isSelecting
          ? { checked, disabled: isDeleting || remove?.availability.state !== 'enabled' }
          : { selected, disabled: isDeleting }
      }
      disabled={isDeleting || (isSelecting && remove?.availability.state !== 'enabled')}
      onPress={isSelecting ? () => selection.toggle(selectionKey) : undefined}
      testID={`sidebar-session-${session.ref.sessionId}`}
    >
      {({ pressed }) =>
        renderCanvas(
          <Drawer.Row
            flushEnd={Boolean(branch)}
            leading={
              position ? <Drawer.Indent leading={leading} depth={position.depth} /> : leading
            }
            pressed={position ? false : pressed}
          >
            <SidebarSessionContent
              completed={Boolean(session.completedAt)}
              isCloud={isCloud}
              pinned={Boolean(session.pinned)}
              title={baseLabel}
              status={status}
              isSelected={!isSelecting && selected}
              hasTrailing={isSelecting}
            />
            {isSelecting ? (
              <SidebarSelectionCell
                disabled={isDeleting || remove?.availability.state !== 'enabled'}
                selected={checked}
              />
            ) : null}
          </Drawer.Row>,
          position ? { pressed } : undefined,
        )
      }
    </ContextMenu.Trigger>
  );
  const renderBranchContent = (renderCanvas: (content: ReactNode) => ReactNode) => (
    <Drawer.Inset role="content">
      {isSelecting ? (
        renderRow(renderCanvas)
      ) : (
        <ContextMenuLink
          href={href}
          items={isDeleting ? [] : menu}
          onPress={(event) => navigateToSession(href, event, { replace })}
          replace={replace}
        >
          {renderRow(renderCanvas)}
        </ContextMenuLink>
      )}
    </Drawer.Inset>
  );
  // Flat rows never wrap the canvas; prebuilding the element lets collapsing disclosures bail out.
  const flatBranchContent = position ? undefined : renderBranchContent(renderIdentityCanvas);
  return (
    <>
      <SidebarDisclosureBranch
        animateLayout={animateLayout}
        position={position}
        leading={leading}
        selected={!isSelecting && selected}
        disclosure={
          branch ? (
            <SidebarSessionBranchToggle
              action={branch}
              title={session.title}
              sessionId={session.ref.sessionId}
              disabled={isDeleting}
            />
          ) : undefined
        }
      >
        {(renderCanvas) => flatBranchContent ?? renderBranchContent(renderCanvas)}
      </SidebarDisclosureBranch>
      {children}
    </>
  );
});

function SidebarSessionContent({
  title,
  status,
  isCloud = false,
  pinned = false,
  completed = false,
  isSelected = false,
  hasTrailing = false,
}: {
  title: string;
  status?: ConversationListStatus;
  isCloud?: boolean;
  pinned?: boolean;
  completed?: boolean;
  isSelected?: boolean;
  hasTrailing?: boolean;
}) {
  const label = <Drawer.Label selected={isSelected}>{title}</Drawer.Label>;
  if (!isCloud && !pinned && !completed && !status && !hasTrailing) return label;
  return (
    <>
      <Inline align="center" gap="snug" size="remaining">
        {pinned ? <Glyph icon={PinIcon} size="indicator" tone="muted" fixed /> : null}
        {label}
        {isCloud ? <CloudMark /> : null}
      </Inline>
      {status ? (
        <SidebarSessionStatus status={status} />
      ) : completed ? (
        <ContentStack size="fixed">
          <Glyph icon={CircleCheckIcon} size="indicator" tone="muted" fixed />
        </ContentStack>
      ) : null}
    </>
  );
}

function SidebarSessionStatus({ status }: { status?: ConversationListStatus }) {
  const { t } = useI18n();

  if (status === 'awaiting-approval' || status === 'awaiting-input')
    return (
      <ContentStack size="fixed">
        <Typography.Caption emphasis="medium" tone="warning" numberOfLines={1}>
          {t(
            status === 'awaiting-input'
              ? 'session.status.awaitingInputShort'
              : 'session.status.awaitingApprovalShort',
          )}
        </Typography.Caption>
      </ContentStack>
    );
  if (!status) return null;
  return (
    <ContentStack size="fixed">
      <Drawer.Status
        state={status === 'running' ? 'pending' : status === 'failed' ? 'error' : 'success'}
      />
    </ContentStack>
  );
}

function LoadMore({
  onPress,
  disabled,
  leading,
  label,
  renderCanvas,
  testID,
}: {
  onPress(): void;
  disabled?: boolean;
  leading?: ReactNode;
  label?: string;
  renderCanvas?: (content: ReactNode, options?: { pressed?: boolean }) => ReactNode;
  testID?: string;
}) {
  const { t } = useI18n();
  return (
    <Drawer.Button
      accessibilityLabel={label ?? t('session.list.loadMore')}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
    >
      {({ pressed }) => {
        const row = (
          <Drawer.Row pressed={renderCanvas ? false : pressed} leading={leading}>
            <Typography.Description fit="remaining" numberOfLines={1}>
              {label ?? t('session.list.loadMore')}
            </Typography.Description>
          </Drawer.Row>
        );
        return renderCanvas ? renderCanvas(row, { pressed }) : row;
      }}
    </Drawer.Button>
  );
}

function SidebarSessionBranchToggle({
  action,
  title,
  sessionId,
  disabled,
}: {
  action: DrawerBranchAction;
  title: string;
  sessionId: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Drawer.Toggle
      action={action}
      disabled={disabled}
      accessibilityLabel={t(
        action.expanded ? 'conversation.destination.collapse' : 'conversation.destination.expand',
        { name: title || t('session.list.untitled') },
      )}
      testID={`sidebar-session-expand-${sessionId}`}
    />
  );
}
