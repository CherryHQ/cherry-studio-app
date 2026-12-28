import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { ContentState, useToast } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { router, useLocalSearchParams } from 'expo-router';
import {
  type ComponentProps,
  type RefObject,
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Keyboard, type ViewInstance } from 'react-native';

import { useBackgroundTaskNotifications } from '@/frontend/appShell/backgroundActivity';
import {
  type AgentSummary,
  ConversationSourceBoundary,
  useResolvedConversationAgent,
} from '@/frontend/appShell/conversation';
import {
  type RemoteConversationSnapshot,
  type RemoteConversationSource,
  remoteDraftKey,
  useConversation,
  useRemoteAgentAvatarUri,
  useRemoteConversationSource,
} from '@/frontend/appShell/conversation/remote';
import { MainHeaderView } from '@/frontend/appShell/header';
import {
  parseRemoteChatRoute,
  type RemoteChatRouteParams,
  type RemoteChatTarget,
} from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { useSidebarPresence } from '@/frontend/appShell/sidebar';
import { type AgentPickerItem, AgentPickerSheet } from '@/frontend/components/AgentPicker';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { useI18n } from '@/frontend/i18n';

import { ChatScreenFrame } from '../../components/ChatScreenFrame';
import { RemoteAgentDetailSheet } from '../RemoteAgentDetailSheet';
import { RemoteConversationBody, useRemoteConversation } from '../RemoteConversationBody';
import { useRemoteChatNavigation } from '../useRemoteChatNavigation';

export function RemoteChatScreen() {
  const target = parseRemoteChatRoute(useLocalSearchParams<RemoteChatRouteParams>());
  return target.connectionId ? (
    <ConversationSourceBoundary
      key={target.connectionId}
      source={{ kind: 'desktop', connectionId: target.connectionId }}
      fallback={(state) => <RemoteChatUnavailable state={state} />}
    >
      <RemoteChatRoute target={target} />
    </ConversationSourceBoundary>
  ) : (
    <RemoteChatUnavailable state="unpaired" />
  );
}
function RemoteChatUnavailable({ state }: { state: 'loading' | 'error' | 'unpaired' }) {
  const { t } = useI18n();
  const returnToLocalAction = {
    children: t('remoteAgent.local'),
    onPress: () => {
      Keyboard.dismiss();
      router.replace('/');
    },
  };
  return (
    <ChatScreenFrame header={UnresolvedRemoteHeader}>
      <StateRegion placement="fill">
        {state === 'loading' ? (
          <ContentState.Loading title={t('remoteAgent.connecting')} />
        ) : state === 'error' ? (
          <ContentState.Error
            title={t('remoteAgent.loadFailed')}
            primaryAction={{
              children: t('settings.deviceConnections.title'),
              onPress: () => router.push('/settings/device-connections'),
            }}
            secondaryAction={returnToLocalAction}
          />
        ) : (
          <ContentState.Empty
            title={t('settings.deviceConnections.empty')}
            description={t('settings.deviceConnections.emptyDescription')}
            primaryAction={{
              children: t('settings.deviceConnections.scan.action'),
              onPress: () => router.replace(destinations.scan()),
            }}
            secondaryAction={returnToLocalAction}
          />
        )}
      </StateRegion>
    </ChatScreenFrame>
  );
}
function UnresolvedRemoteHeader(props: {
  agentActivity?: CherryIpState;
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
  selection?: { selectedCount: number; onExit(): void };
}) {
  return <MainHeaderView {...props} />;
}

function RemoteAgentPickerAvatar({
  agent,
  enabled,
  source,
  size,
}: {
  agent: AgentPickerItem;
  enabled: boolean;
  source: RemoteConversationSource;
  size: number;
}) {
  // Pass source.state explicitly because BottomSheet portals outside ConversationSourceBoundary,
  // and pause reads while the retained sheet is dismissed so queued picker reads never starve chat.
  const remoteAvatarUri = useRemoteAgentAvatarUri(
    agent.remoteAvatar,
    source.catalog,
    source.state,
    enabled,
  );
  return (
    <AgentAvatar
      avatar={agent.avatar}
      emoji={agent.emoji}
      name={agent.name}
      size={size}
      uri={remoteAvatarUri ?? agent.avatarUri}
    />
  );
}

const HeaderContext = createContext<{
  agent?: AgentSummary;
  agents: ComponentProps<typeof AgentPickerSheet>['catalog'];
  navigation?: ReturnType<typeof useRemoteChatNavigation>;
  prepareControls?: RemoteConversationSnapshot['actions']['prepareControls'];
  sessionId?: string;
} | null>(null);
function RemoteHeader(props: {
  agentActivity?: CherryIpState;
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
  selection?: { selectedCount: number; onExit(): void };
}) {
  const { agent, agents, navigation, prepareControls, sessionId } = use(HeaderContext)!;
  const { t } = useI18n();
  const { toast } = useToast();
  const source = useRemoteConversationSource();
  const layout = useOptionalNavigationShellLayout();
  const showAgentSwitch = Boolean(navigation && layout?.shellMode === 'wide-rail');
  const remoteAvatarUri = useRemoteAgentAvatarUri(
    agent?.remoteAvatar,
    source.catalog,
    source.state,
  );
  const headerAgent = useMemo(
    () =>
      agent && remoteAvatarUri && agent.avatarUri !== remoteAvatarUri
        ? { ...agent, avatarUri: remoteAvatarUri }
        : agent,
    [agent, remoteAvatarUri],
  );
  const [detailOpen, setDetailOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [isPreparingControls, setIsPreparingControls] = useState(false);
  const openPickerAfterDetailRef = useRef(false);
  const agentId = agent?.id;
  const handleNewChat = useCallback(() => {
    navigation?.startNewChat(agentId);
  }, [agentId, navigation]);
  const handleAgentPress = useCallback(() => {
    Keyboard.dismiss();
    if (agent) setDetailOpen(true);
    else if (navigation) setPickerOpen(true);
  }, [agent, navigation]);
  const handleAgentSwitch = useCallback(() => {
    Keyboard.dismiss();
    setPickerOpen(true);
  }, []);
  const handleSwitchFromDetail = useCallback(() => {
    openPickerAfterDetailRef.current = true;
    setDetailOpen(false);
  }, []);
  const handleDetailClosed = useCallback(() => {
    if (!openPickerAfterDetailRef.current) return;
    openPickerAfterDetailRef.current = false;
    setPickerOpen(true);
  }, []);
  const handlePrepareControls = useCallback(async () => {
    if (!prepareControls || prepareControls.availability.state !== 'enabled') return;
    setIsPreparingControls(true);
    try {
      const result = await prepareControls.execute(undefined);
      if (result.state === 'rejected' || result.state === 'interrupted') {
        toast.show({ label: t('remoteAgent.controls.updateFailed'), variant: 'danger' });
      }
    } finally {
      setIsPreparingControls(false);
    }
  }, [prepareControls, t, toast]);
  const renderPickerAvatar = useCallback(
    (item: AgentPickerItem, size: number) => (
      <RemoteAgentPickerAvatar agent={item} enabled={pickerOpen} source={source} size={size} />
    ),
    [pickerOpen, source],
  );
  return (
    <>
      <MainHeaderView
        {...props}
        agent={headerAgent}
        onNewChat={navigation ? handleNewChat : undefined}
        onAgentPress={agent || navigation ? handleAgentPress : undefined}
        onAgentSwitch={showAgentSwitch ? handleAgentSwitch : undefined}
      />
      {agent ? (
        <RemoteAgentDetailSheet
          agent={agent}
          agentAvatarUri={remoteAvatarUri ?? agent.avatarUri ?? undefined}
          isPreparingControls={isPreparingControls}
          onClose={() => setDetailOpen(false)}
          onClosed={handleDetailClosed}
          onPrepareControls={prepareControls ? handlePrepareControls : undefined}
          onSwitchAgent={navigation ? handleSwitchFromDetail : undefined}
          open={detailOpen}
          sessionId={sessionId}
        />
      ) : null}
      {navigation ? (
        <AgentPickerSheet
          testID="main-header-agent-picker"
          catalog={agents}
          currentAgentId={agent?.id}
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          onSelect={navigation.selectAgent}
          renderAvatar={renderPickerAvatar}
        />
      ) : null}
    </>
  );
}
function RemoteChatRoute({ target }: { target: RemoteChatTarget }) {
  const source = useRemoteConversationSource();
  const navigation = useRemoteChatNavigation(target, source);
  const opened = useConversation(
    target.sessionId ? { source: source.ref, sessionId: target.sessionId } : undefined,
    source,
  );
  return <RemoteChatSession target={target} opened={opened} navigation={navigation} />;
}

type RemoteChatSessionProps = { opened: ReturnType<typeof useConversation> } & (
  | { target: RemoteChatTarget; navigation: ReturnType<typeof useRemoteChatNavigation> }
  | { target: RemoteChatTarget & { sessionId: string }; navigation?: never }
);

function RemoteChatNotificationObserver({
  connectionId,
  sessionId,
}: {
  connectionId?: string;
  sessionId?: string;
}) {
  const sidebarPresence = useSidebarPresence();
  useBackgroundTaskNotifications(
    connectionId && sessionId ? { kind: 'remote-chat', connectionId, sessionId } : undefined,
    sidebarPresence !== 'open',
  );
  return null;
}

export function RemoteChatSession({ target, opened, navigation }: RemoteChatSessionProps) {
  const source = useRemoteConversationSource();
  const connectionId = source.ref.connectionId;
  const conversation = useRemoteConversation(opened);
  const { agent, agents } = useResolvedConversationAgent(
    conversation.snapshot.agentId ?? target.agentId,
    !target.sessionId,
  );
  const sessionKey = `session:${target.sessionId}`;
  const identity = navigation?.identity ?? sessionKey;
  const draftKey = remoteDraftKey(source, target.sessionId ? sessionKey : identity);
  const { items, isError, isLoading, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } =
    agents;
  const prepareControls = conversation.snapshot.actions.prepareControls;
  const header = useMemo(
    () => ({
      agent,
      agents: {
        items,
        isError,
        isLoading,
        refetch,
        hasNextPage,
        isFetchingNextPage,
        fetchNextPage,
      },
      navigation,
      prepareControls,
      sessionId: target.sessionId,
    }),
    [
      agent,
      items,
      isError,
      isLoading,
      refetch,
      hasNextPage,
      isFetchingNextPage,
      fetchNextPage,
      navigation,
      prepareControls,
      target.sessionId,
    ],
  );
  return (
    <HeaderContext value={header}>
      <RemoteChatNotificationObserver connectionId={connectionId} sessionId={target.sessionId} />
      <RemoteConversationBody
        {...conversation}
        source={source}
        connectionId={connectionId}
        target={target}
        agent={agent}
        agents={agents}
        draftId={navigation?.draftId}
        draftKey={draftKey}
        identity={identity}
        onSessionCreated={navigation?.onSessionCreated}
        header={RemoteHeader}
      />
    </HeaderContext>
  );
}
