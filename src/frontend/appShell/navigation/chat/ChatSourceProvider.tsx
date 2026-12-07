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

import { chatHref, chatRouteParams, type ChatTarget, parseChatRoute } from './chatRoute';
import {
  parseRemoteChatRoute,
  remoteChatHref,
  type RemoteChatRouteParams,
  type RemoteChatTarget,
} from './remoteChatRoute';
import {
  parseTeamChatRoute,
  teamChatHref,
  type TeamChatTarget,
  type TeamChatRouteParams,
} from './teamChatRoute';

type ChatSource = 'local' | 'remote' | 'team';
type ChatSourceNavigation = {
  source: ChatSource;
  /** Whether a chat, rather than another page beside the sidebar, fills the content region. */
  isChatFocused: boolean;
  remoteTarget: RemoteChatTarget;
  teamTarget: TeamChatTarget;
  openLocal(target: ChatTarget): void;
  openTeam(target: TeamChatTarget): void;
  viewMode: 'sessions' | 'agents';
  remoteViewMode: 'sessions' | 'agents';
  setViewMode(mode: 'sessions' | 'agents'): Promise<void>;
  /** Opens the phone's own chats, or a paired desktop's when an id is given. */
  selectDevice(connectionId?: string): void;
};
const Context = createContext<ChatSourceNavigation | null>(null);
const LocalChatContext = createContext<ChatTarget | undefined>(undefined);

/**
 * The drawer owns source navigation; each source keeps its own last chat target. Pages opened beside
 * the sidebar keep the chat they cover as the current source, so the sidebar does not switch
 * catalogs while one of them is showing.
 */
export function ChatSourceProvider({ children }: PropsWithChildren) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useGlobalSearchParams<RemoteChatRouteParams & TeamChatRouteParams>();
  const isChatFocused = pathname === '/' || pathname === '/remote' || pathname === '/team';
  const coveredChat = useRef<{
    params: RemoteChatRouteParams & TeamChatRouteParams;
    pathname: string;
  }>({
    params: {},
    pathname: '/',
  });
  useLayoutEffect(() => {
    if (isChatFocused) coveredChat.current = { params, pathname };
  }, [isChatFocused, params, pathname]);

  // Updates to the snapshot are committed only while this render uses the live route.
  // eslint-disable-next-line react-hooks/refs
  const chat = isChatFocused ? { params, pathname } : coveredChat.current;
  const rawSource: ChatSource =
    chat.pathname === '/team' ? 'team' : chat.pathname === '/remote' ? 'remote' : 'local';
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
  const localRoute = useMemo(() => parseChatRoute(chat.params), [chat.params]);
  const localChat =
    source === 'local' && localRoute.status === 'ready' ? localRoute.target : undefined;
  const deviceSelection = useRef({ localRoute, pathname, remoteTarget, source, teamTarget });
  useLayoutEffect(() => {
    deviceSelection.current = { localRoute, pathname, remoteTarget, source, teamTarget };
  }, [localRoute, pathname, remoteTarget, source, teamTarget]);
  const lastLocal = useRef<ChatTarget | undefined>(undefined);
  const lastRemote = useRef<RemoteChatTarget | undefined>(undefined);
  const lastTeam = useRef<TeamChatTarget | undefined>(undefined);
  const lastPhoneKind = useRef<'local' | 'team'>('local');
  const [localViewMode, setLocalViewMode] = usePreference('ui.sidebar.recent_view_mode');
  const [remoteViewMode, setRemoteViewMode] = useState<'sessions' | 'agents'>('agents');
  const openLocal = useCallback(
    (target: ChatTarget) => {
      const { pathname, remoteTarget, source, teamTarget } = deviceSelection.current;
      Keyboard.dismiss();
      if (source === 'team') lastTeam.current = teamTarget;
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
      const { localRoute, pathname, remoteTarget, source } = deviceSelection.current;
      Keyboard.dismiss();
      if (source === 'local' && localRoute.status === 'ready')
        lastLocal.current = localRoute.target;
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
      const { localRoute, remoteTarget, source, teamTarget } = deviceSelection.current;
      if (!connectionId) {
        if (source !== 'remote') return;
        Keyboard.dismiss();
        lastRemote.current = remoteTarget;
        router.replace(
          lastPhoneKind.current === 'team' && lastTeam.current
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
      isChatFocused,
      remoteTarget,
      teamTarget,
      openLocal,
      openTeam,
      selectDevice,
      viewMode: source === 'remote' ? remoteViewMode : localViewMode,
      remoteViewMode,
      setViewMode,
    }),
    [
      source,
      isChatFocused,
      remoteTarget,
      teamTarget,
      openLocal,
      openTeam,
      selectDevice,
      localViewMode,
      remoteViewMode,
      setViewMode,
    ],
  );
  return (
    <Context value={value}>
      <LocalChatContext value={localChat}>{children}</LocalChatContext>
    </Context>
  );
}

export function useOptionalChatSource() {
  return use(Context);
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
