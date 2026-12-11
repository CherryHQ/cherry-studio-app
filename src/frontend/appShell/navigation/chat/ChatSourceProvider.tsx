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

import { chatHref, type ChatTarget, parseChatRoute } from './chatRoute';
import {
  parseRemoteChatRoute,
  remoteChatHref,
  type RemoteChatRouteParams,
  type RemoteChatTarget,
} from './remoteChatRoute';

type ChatSource = 'local' | 'remote';
export type FocusSource = { get(): boolean; subscribe(listener: () => void): () => void };

type ChatSourceNavigation = {
  source: ChatSource;
  remoteTarget: RemoteChatTarget;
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
  const params = useGlobalSearchParams<RemoteChatRouteParams>();
  const isChatFocused = pathname === '/' || pathname === '/remote';
  const [coveredChat, setCoveredChat] = useState<{
    params: RemoteChatRouteParams;
    pathname: string;
  }>(() => (isChatFocused ? { params, pathname } : { params: {}, pathname: '/' }));
  // Keep the last chat behind other pages, even when the covering route has chat-like params.
  let chat = coveredChat;
  if (
    isChatFocused &&
    (coveredChat.pathname !== pathname || !deepEqual(coveredChat.params, params))
  ) {
    chat = { params, pathname };
    setCoveredChat(chat);
  }
  const rawSource: ChatSource = chat.pathname === '/remote' ? 'remote' : 'local';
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
  const localRoute = useMemo(() => parseChatRoute(chat.params), [chat.params]);
  const nextLocalChat =
    source === 'local' && localRoute.status === 'ready' ? localRoute.target : undefined;
  const [stableLocalChat, setStableLocalChat] = useState<ChatTarget | undefined>(nextLocalChat);
  if (!sameChatTarget(stableLocalChat, nextLocalChat)) setStableLocalChat(nextLocalChat);
  const deviceSelection = useRef({ localRoute, remoteTarget, source });
  useLayoutEffect(() => {
    deviceSelection.current = { localRoute, remoteTarget, source };
  }, [localRoute, remoteTarget, source]);
  const lastLocal = useRef<ChatTarget | undefined>(undefined);
  const lastRemote = useRef<RemoteChatTarget | undefined>(undefined);
  const [localViewMode, setLocalViewMode] = usePreference('ui.sidebar.recent_view_mode');
  const [remoteViewMode, setRemoteViewMode] = useState<'sessions' | 'agents'>('agents');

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
      const { localRoute, remoteTarget, source } = deviceSelection.current;
      if (!connectionId) {
        if (source === 'local') return;
        Keyboard.dismiss();
        lastRemote.current = remoteTarget;
        router.replace(lastLocal.current ? chatHref(lastLocal.current) : '/');
        return;
      }
      if (source === 'remote' && connectionId === remoteTarget.connectionId) return;
      if (source === 'local' && localRoute.status === 'ready')
        lastLocal.current = localRoute.target;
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
    router.replace(lastLocal.current ? chatHref(lastLocal.current) : '/');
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
      if (source === 'local') await setLocalViewMode(mode);
      else setRemoteViewMode(mode);
    },
    [source, setLocalViewMode],
  );
  const value = useMemo(
    () => ({
      source,
      remoteTarget,
      selectDevice,
      viewMode: source === 'local' ? localViewMode : remoteViewMode,
      remoteViewMode,
      setViewMode,
    }),
    [source, remoteTarget, selectDevice, localViewMode, remoteViewMode, setViewMode],
  );
  return (
    <Context value={value}>
      <ChatFocusContext value={isChatFocused}>
        <LocalChatContext value={stableLocalChat}>{children}</LocalChatContext>
      </ChatFocusContext>
    </Context>
  );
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
