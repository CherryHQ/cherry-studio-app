import { ContentState } from '@cherrystudio/ui/components';
import { router, useLocalSearchParams } from 'expo-router';
import { type ComponentProps, type RefObject, createContext, use, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, View, type ViewInstance } from 'react-native';

import { useBackgroundTaskNotifications } from '@/frontend/appShell/backgroundActivity';
import {
  type AgentSummary,
  ConversationSourceBoundary,
  useResolvedConversationAgent,
} from '@/frontend/appShell/conversation';
import {
  remoteDraftKey,
  useConversation,
  useRemoteConversationSource,
} from '@/frontend/appShell/conversation/remote';
import { MainHeaderView } from '@/frontend/appShell/header';
import {
  parseRemoteChatRoute,
  type RemoteChatRouteParams,
  type RemoteChatTarget,
} from '@/frontend/appShell/navigation/chat';
import { useSidebarPresence } from '@/frontend/appShell/sidebar';
import { AgentPickerSheet } from '@/frontend/components/AgentPicker';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';

import { ChatScreenFrame } from '../components/ChatScreenFrame';
import { RemoteConversationBody, useRemoteConversation } from './RemoteConversationBody';
import { useRemoteChatNavigation } from './useRemoteChatNavigation';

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
  const { t } = useTranslation();
  const returnToLocalAction = {
    children: t('remoteAgent.local'),
    onPress: () => {
      Keyboard.dismiss();
      router.replace('/');
    },
  };
  return (
    <ChatScreenFrame header={UnresolvedRemoteHeader}>
      <View className="flex-1 justify-center px-8 py-16">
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
              onPress: () => router.replace('/settings/device-connections/scan'),
            }}
            secondaryAction={returnToLocalAction}
          />
        )}
      </View>
    </ChatScreenFrame>
  );
}
function UnresolvedRemoteHeader(props: {
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
  selection?: { selectedCount: number; onExit(): void };
}) {
  return <MainHeaderView {...props} />;
}

const HeaderContext = createContext<{
  agent?: AgentSummary;
  agents: ComponentProps<typeof AgentPickerSheet>['catalog'];
  navigation?: ReturnType<typeof useRemoteChatNavigation>;
  onNewChat?: () => void;
} | null>(null);
function RemoteHeader(props: {
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
  selection?: { selectedCount: number; onExit(): void };
}) {
  const { agent, agents, navigation, onNewChat } = use(HeaderContext)!;
  const [pickerOpen, setPickerOpen] = useState(false);
  if (!navigation) return <MainHeaderView {...props} agent={agent} />;
  return (
    <>
      <MainHeaderView
        {...props}
        agent={agent}
        onNewChat={onNewChat}
        onAgentPress={() => {
          Keyboard.dismiss();
          setPickerOpen(true);
        }}
      />
      <AgentPickerSheet
        testID="main-header-agent-picker"
        catalog={agents}
        currentAgentId={agent?.id}
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={navigation.selectAgent}
      />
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

export function RemoteChatSession({ target, opened, navigation }: RemoteChatSessionProps) {
  const sidebarPresence = useSidebarPresence();
  const source = useRemoteConversationSource();
  const connectionId = source.ref.connectionId;
  const conversation = useRemoteConversation(opened);
  useBackgroundTaskNotifications(
    connectionId && target.sessionId
      ? { kind: 'remote-chat', connectionId, sessionId: target.sessionId }
      : undefined,
    sidebarPresence !== 'open',
  );
  const { agent, agents } = useResolvedConversationAgent(
    conversation.snapshot.agentId ?? target.agentId,
    !target.sessionId,
  );
  const startNewChat = useCommittedCallback(() => navigation?.startNewChat(agent?.id));
  const onNewChat = navigation ? startNewChat : undefined;
  const sessionKey = `session:${target.sessionId}`;
  const identity = navigation?.identity ?? sessionKey;
  const draftKey = remoteDraftKey(source, target.sessionId ? sessionKey : identity);
  const { items, isError, isLoading, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } =
    agents;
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
      onNewChat,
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
      onNewChat,
    ],
  );
  return (
    <HeaderContext value={header}>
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
        onNewChat={onNewChat}
        header={RemoteHeader}
      />
    </HeaderContext>
  );
}
