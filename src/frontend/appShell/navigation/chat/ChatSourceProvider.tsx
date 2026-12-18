import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import {
  createContext,
  type PropsWithChildren,
  use,
  useRef,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
} from 'react';
import { Keyboard } from 'react-native';

import { usePreference } from '@/frontend/data/hooks';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';
import { deepEqual } from '@/shared/utils/deepEqual';

import { chatHref, chatRouteParams, type ChatTarget, parseChatRoute } from './chatRoute';
import {
  parseRemoteChatRoute,
  remoteChatHref,
  type RemoteChatRouteParams,
  type RemoteChatTarget,
} from './remoteChatRoute';
import {
  parseSshAgentChatRoute,
  sshAgentChatHref,
  type SshAgentChatRouteParams,
  type SshAgentChatTarget,
} from './sshAgentChatRoute';
import {
  parseTeamChatRoute,
  teamChatHref,
  type TeamChatTarget,
  type TeamChatRouteParams,
} from './teamChatRoute';

type ChatSource = 'local' | 'remote' | 'team' | 'ssh-agent';
export type FocusSource = { get(): boolean; subscribe(listener: () => void): () => void };

type ChatSourceNavigation = {
  source: ChatSource;
  remoteTarget: RemoteChatTarget;
  teamTarget: TeamChatTarget;
  sshAgentTarget: SshAgentChatTarget;
  openLocal(target: ChatTarget): void;
  openTeam(target: TeamChatTarget): void;
  openSshAgent(target: SshAgentChatTarget): void;
  viewMode: 'sessions' | 'agents';
  remoteViewMode: 'sessions' | 'agents';
  setViewMode(mode: 'sessions' | 'agents'): Promise<void>;
  /** Opens the phone's own chats, or a paired desktop's when an id is given. */
  selectDevice(connectionId?: string): void;
};
const Context = createContext<ChatSourceNavigation | null>(null);
const ChatFocusContext = createContext(false);
const LocalChatContext = createContext<ChatTarget | undefined>(undefined);

function sameChatTarget(a: ChatTarget | undefined, b: ChatTarget | undefined) {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.composerHandoff !== b.composerHandoff || a.selectionHandoff !== b.selectionHandoff)
    return false;
  if (a.kind === 'session' && b.kind === 'session')
    return (
      a.sessionId === b.sessionId &&
      a.messageId === b.messageId &&
      a.messageRequestId === b.messageRequestId
    );
  return (
    a.kind === 'draft' &&
    b.kind === 'draft' &&
    a.agentId === b.agentId &&
    a.draftId === b.draftId &&
    a.workspaceDraftId === b.workspaceDraftId &&
    a.sshDraftId === b.sshDraftId
  );
}

/**
 * The drawer owns source navigation; each source keeps its own last chat target. Pages opened beside
 * the sidebar keep the chat they cover as the current source, so the sidebar does not switch
 * catalogs while one of them is showing.
 */
export function ChatSourceProvider({ children }: PropsWithChildren) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useGlobalSearchParams<
    RemoteChatRouteParams & TeamChatRouteParams & SshAgentChatRouteParams
  >();
  const isChatFocused =
    pathname === '/' || pathname === '/remote' || pathname === '/team' || pathname === '/ssh-agent';
  const [coveredChat, setCoveredChat] = useState<{
    params: RemoteChatRouteParams & TeamChatRouteParams & SshAgentChatRouteParams;
    pathname: string;
  }>(() => (isChatFocused ? { params, pathname } : { params: {}, pathname: '/' }));
  // Keep the last chat behind other pages, even when the covering route has chat-like params.
  const nextChat =
    isChatFocused && (coveredChat.pathname !== pathname || !deepEqual(coveredChat.params, params))
      ? { params, pathname }
      : null;
  if (nextChat) setCoveredChat(nextChat);
  const chat = nextChat ?? coveredChat;
  const rawSource: ChatSource =
    chat.pathname === '/team'
      ? 'team'
      : chat.pathname === '/ssh-agent'
        ? 'ssh-agent'
        : chat.pathname === '/remote'
          ? 'remote'
          : 'local';
  const {
    connections,
    error: connectionsError,
    isLoading: isConnectionsLoading,
  } = useDesktopConnections();
  const { agentId, connectionId, draftId, sessionId } = parseRemoteChatRoute(
    rawSource === 'remote' ? chat.params : {},
  );
  const connectionsSettled = !isConnectionsLoading && !connectionsError;
  const isMissingRemoteConnection =
    rawSource === 'remote' &&
    Boolean(connectionId) &&
    connectionsSettled &&
    !connections.some((connection) => connection.id === connectionId);
  const fallbackConnection =
    connections.find((connection) => connection.status === 'paired') ?? connections[0];
  const source: ChatSource = isMissingRemoteConnection && !fallbackConnection ? 'local' : rawSource;
  const remoteTarget = useMemo(
    () => (source === 'remote' ? { agentId, connectionId, draftId, sessionId } : {}),
    [agentId, connectionId, draftId, sessionId, source],
  );
  const {
    bindingId: teamBindingId,
    agentId: teamAgentId,
    sessionId: teamSessionId,
  } = parseTeamChatRoute(source === 'team' ? chat.params : {});
  const teamTarget = useMemo(
    () => ({ bindingId: teamBindingId, agentId: teamAgentId, sessionId: teamSessionId }),
    [teamBindingId, teamAgentId, teamSessionId],
  );
  const {
    profileId: sshProfileId,
    engineId: sshEngineId,
    sessionId: sshSessionId,
  } = parseSshAgentChatRoute(source === 'ssh-agent' ? chat.params : {});
  const sshAgentTarget = useMemo(
    () => ({ profileId: sshProfileId, engineId: sshEngineId, sessionId: sshSessionId }),
    [sshEngineId, sshProfileId, sshSessionId],
  );
  const localRoute = useMemo(() => parseChatRoute(chat.params), [chat.params]);
  const nextLocalChat =
    source === 'local' && localRoute.status === 'ready' ? localRoute.target : undefined;
  const [stableLocalChat, setStableLocalChat] = useState<ChatTarget | undefined>(nextLocalChat);
  if (!sameChatTarget(stableLocalChat, nextLocalChat)) setStableLocalChat(nextLocalChat);
  const deviceSelection = useRef({
    localRoute,
    pathname,
    remoteTarget,
    source,
    sshAgentTarget,
    teamTarget,
  });
  useLayoutEffect(() => {
    deviceSelection.current = {
      localRoute,
      pathname,
      remoteTarget,
      source,
      sshAgentTarget,
      teamTarget,
    };
  }, [localRoute, pathname, remoteTarget, source, sshAgentTarget, teamTarget]);
  const lastLocal = useRef<ChatTarget | undefined>(undefined);
  const lastRemote = useRef<RemoteChatTarget | undefined>(undefined);
  const lastTeam = useRef<TeamChatTarget | undefined>(undefined);
  const lastSshAgent = useRef<SshAgentChatTarget | undefined>(undefined);
  const lastPhoneKind = useRef<'local' | 'team' | 'ssh-agent'>('local');
  const [localViewMode, setLocalViewMode] = usePreference('ui.sidebar.recent_view_mode');
  const [remoteViewMode, setRemoteViewMode] = useState<'sessions' | 'agents'>('agents');
  const openLocal = useCallback(
    (target: ChatTarget) => {
      const { pathname, remoteTarget, source, sshAgentTarget, teamTarget } =
        deviceSelection.current;
      Keyboard.dismiss();
      if (source === 'team') lastTeam.current = teamTarget;
      if (source === 'ssh-agent') lastSshAgent.current = sshAgentTarget;
      if (source === 'remote') lastRemote.current = remoteTarget;
      lastLocal.current = target;
      lastPhoneKind.current = 'local';
      if (pathname === '/') router.setParams(chatRouteParams(target));
      else router.replace(chatHref(target));
    },
    [router],
  );
  const openTeam = useCallback(
    (target: TeamChatTarget) => {
      const { localRoute, pathname, remoteTarget, source, sshAgentTarget } =
        deviceSelection.current;
      Keyboard.dismiss();
      if (source === 'local' && localRoute.status === 'ready')
        lastLocal.current = localRoute.target;
      if (source === 'ssh-agent') lastSshAgent.current = sshAgentTarget;
      if (source === 'remote') lastRemote.current = remoteTarget;
      lastTeam.current = target;
      lastPhoneKind.current = 'team';
      // Expo Router merges params. An explicit undefined sessionId replaces the previous one.
      if (pathname === '/team')
        router.setParams({
          bindingId: target.bindingId,
          agentId: target.agentId,
          sessionId: target.sessionId,
        });
      else router.replace(teamChatHref(target));
    },
    [router],
  );
  const openSshAgent = useCallback(
    (target: SshAgentChatTarget) => {
      const { localRoute, pathname, remoteTarget, source, teamTarget } = deviceSelection.current;
      Keyboard.dismiss();
      if (source === 'local' && localRoute.status === 'ready')
        lastLocal.current = localRoute.target;
      if (source === 'team') lastTeam.current = teamTarget;
      if (source === 'remote') lastRemote.current = remoteTarget;
      lastSshAgent.current = target;
      lastPhoneKind.current = 'ssh-agent';
      if (pathname === '/ssh-agent')
        router.setParams({
          profileId: target.profileId,
          engineId: target.engineId,
          sessionId: target.sessionId,
        });
      else router.replace(sshAgentChatHref(target));
    },
    [router],
  );

  const openRemote = useCallback(
    (target: RemoteChatTarget) => {
      Keyboard.dismiss();
      lastRemote.current = target;
      router.replace(remoteChatHref(target));
    },
    [router],
  );
  const selectDevice = useCallback(
    (connectionId?: string) => {
      const { localRoute, remoteTarget, source, sshAgentTarget, teamTarget } =
        deviceSelection.current;
      if (!connectionId) {
        if (source !== 'remote') return;
        Keyboard.dismiss();
        lastRemote.current = remoteTarget;
        router.replace(
          lastPhoneKind.current === 'ssh-agent' && lastSshAgent.current
            ? sshAgentChatHref(lastSshAgent.current)
            : lastPhoneKind.current === 'team' && lastTeam.current
              ? teamChatHref(lastTeam.current)
              : lastLocal.current
                ? chatHref(lastLocal.current)
                : '/',
        );
        return;
      }
      if (source === 'remote' && connectionId === remoteTarget.connectionId) return;
      if (source === 'local' && localRoute.status === 'ready')
        lastLocal.current = localRoute.target;
      if (source === 'team') {
        lastTeam.current = teamTarget;
        lastPhoneKind.current = 'team';
      } else if (source === 'ssh-agent') {
        lastSshAgent.current = sshAgentTarget;
        lastPhoneKind.current = 'ssh-agent';
      } else if (source === 'local') {
        lastPhoneKind.current = 'local';
      }
      const previous = lastRemote.current;
      // Returning to the last desktop resumes its chat; another desktop starts at its catalog.
      openRemote(
        connectionId === previous?.connectionId ? { ...previous, connectionId } : { connectionId },
      );
    },
    [openRemote, router],
  );

  useEffect(() => {
    if (!isChatFocused || rawSource !== 'remote' || !connectionsSettled) return;
    if (!connectionId) {
      const first = connections.find((connection) => connection.status === 'paired');
      if (first) openRemote({ connectionId: first.id });
      return;
    }
    if (!isMissingRemoteConnection) return;
    if (fallbackConnection) {
      openRemote({ connectionId: fallbackConnection.id });
      return;
    }
    lastRemote.current = undefined;
    Keyboard.dismiss();
    router.replace(
      lastPhoneKind.current === 'team' && lastTeam.current
        ? teamChatHref(lastTeam.current)
        : lastLocal.current
          ? chatHref(lastLocal.current)
          : '/',
    );
  }, [
    connectionId,
    connections,
    connectionsSettled,
    fallbackConnection,
    isChatFocused,
    isMissingRemoteConnection,
    openRemote,
    rawSource,
    router,
  ]);
  const setViewMode = useCallback(
    async (mode: 'sessions' | 'agents') => {
      if (source === 'remote') setRemoteViewMode(mode);
      else await setLocalViewMode(mode);
    },
    [source, setLocalViewMode],
  );
  const value = useMemo(
    () => ({
      source,
      remoteTarget,
      teamTarget,
      sshAgentTarget,
      openLocal,
      openTeam,
      openSshAgent,
      selectDevice,
      viewMode: source === 'remote' ? remoteViewMode : localViewMode,
      remoteViewMode,
      setViewMode,
    }),
    [
      source,
      remoteTarget,
      teamTarget,
      sshAgentTarget,
      openLocal,
      openTeam,
      openSshAgent,
      selectDevice,
      localViewMode,
      remoteViewMode,
      setViewMode,
    ],
  );
  return (
    <Context value={value}>
      <ChatFocusContext value={isChatFocused}>
        <LocalChatContext value={stableLocalChat}>{children}</LocalChatContext>
      </ChatFocusContext>
    </Context>
  );
}

export function useOptionalChatSource() {
  return use(Context);
}

/** Whether a chat fills the content region beside the sidebar. */
export function useIsChatFocused(): boolean {
  return use(ChatFocusContext);
}

export function useChatSource() {
  const value = use(Context);
  if (!value) throw new Error('Chat source navigation requires ChatSourceProvider');
  return value;
}

/** The local chat on screen, or the last one shown while another page covers it. */
export function useLocalChat(): ChatTarget | undefined {
  return use(LocalChatContext);
}
