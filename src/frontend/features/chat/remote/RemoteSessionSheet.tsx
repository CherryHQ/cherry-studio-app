import {
  type ActivityDotTone,
  BottomSheet,
  BottomSheetProvider,
  ContentState,
  Toolbar,
} from '@cherrystudio/ui/components';
import { ContentStack, SheetLayer, StateRegion } from '@cherrystudio/ui/layout';
import { router, useFocusEffect, usePathname } from 'expo-router';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import {
  ConversationSourceBoundary,
  useConversationSourceState,
  useResolvedConversationAgent,
} from '@/frontend/appShell/conversation';
import {
  remoteDraftKey,
  useConversation,
  useRemoteAgentAvatarUri,
  useRemoteConversationSource,
} from '@/frontend/appShell/conversation/remote';
import {
  OpenRemoteSessionSheetContext,
  remoteChatHref,
  type RemoteSessionSheetTarget,
} from '@/frontend/appShell/navigation/chat';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { useBackendModule } from '@/frontend/data';
import { useDesktopConnection } from '@/frontend/hooks/useDesktopConnections';

import { RemoteConversationBody, useRemoteConversation } from './RemoteConversationBody';

type SessionTarget = Extract<RemoteSessionSheetTarget, { sessionId: string }>;
type DispatchTarget = Extract<RemoteSessionSheetTarget, { draftId: string }>;

const SheetConnectionContext = createContext<string | undefined>(undefined);

const ModalHeaderContext = createContext<{
  agentEmoji?: string;
  agentAvatarUri?: string;
  title?: string;
  connectionName?: string;
  status?: string;
  dotTone?: ActivityDotTone;
  isRunning?: boolean;
  expandTarget?: SessionTarget;
  onExpand?: (target: SessionTarget) => void;
}>({});

function renderSheetFallback(state: 'loading' | 'error') {
  return <ModalContentState state={state} />;
}

function RemoteSessionSheetRouteObserver({ onRouteChange }: { onRouteChange: () => void }) {
  const pathname = usePathname();
  const initialPathnameRef = useRef(pathname);
  useLayoutEffect(() => {
    if (initialPathnameRef.current !== pathname) {
      onRouteChange();
    }
  }, [onRouteChange, pathname]);
  return null;
}

export function RemoteSessionSheetHost({ children }: PropsWithChildren) {
  const [sheet, setSheet] = useState<RemoteSessionSheetTarget>();
  const close = useCallback(() => setSheet(undefined), []);
  useFocusEffect(useCallback(() => close, [close]));
  const open = useCallback((target: RemoteSessionSheetTarget) => {
    Keyboard.dismiss();
    setSheet(target);
  }, []);

  return (
    <OpenRemoteSessionSheetContext value={open}>
      {children}
      {sheet ? (
        <>
          <RemoteSessionSheetRouteObserver onRouteChange={close} />
          <SheetLayer>
            <RemoteSessionSheet target={sheet} onClosed={close} />
          </SheetLayer>
        </>
      ) : null}
    </OpenRemoteSessionSheetContext>
  );
}

function RemoteSessionSheet({
  onClosed,
  target,
}: {
  onClosed: () => void;
  target: RemoteSessionSheetTarget;
}) {
  const { connectionId } = target;
  const [isOpen, setIsOpen] = useState(true);
  const expandTargetRef = useRef<SessionTarget | undefined>(undefined);

  const handleClose = useCallback(() => setIsOpen(false), []);
  const handleClosed = useCallback(() => {
    const expandTarget = expandTargetRef.current;
    expandTargetRef.current = undefined;
    onClosed();
    if (expandTarget) router.push(remoteChatHref(expandTarget));
  }, [onClosed]);
  const handleExpand = useCallback((sessionTarget: SessionTarget) => {
    expandTargetRef.current = sessionTarget;
    Keyboard.dismiss();
    setIsOpen(false);
  }, []);

  return (
    <BottomSheetProvider>
      <BottomSheet
        avoidKeyboard
        bodyInset="none"
        onClose={handleClose}
        onClosed={handleClosed}
        open={isOpen}
        size="large"
        testID="remote-session-sheet"
      >
        <SheetConnectionContext value={connectionId}>
          <ConversationSourceBoundary
            key={connectionId}
            source={{ kind: 'desktop', connectionId }}
            fallback={renderSheetFallback}
          >
            {'sessionId' in target ? (
              <RemoteSession onExpand={handleExpand} target={target} />
            ) : (
              <PendingDispatch onExpand={handleExpand} target={target} />
            )}
          </ConversationSourceBoundary>
        </SheetConnectionContext>
      </BottomSheet>
    </BottomSheetProvider>
  );
}

function PendingDispatch({
  onExpand,
  target,
}: {
  onExpand: (target: SessionTarget) => void;
  target: DispatchTarget;
}) {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const getReceipt = useCallback(
    () => source.getDispatch(target.draftId, target.operationId),
    [source, target.draftId, target.operationId],
  );
  const receipt = useSyncExternalStore(source.subscribeDispatches, getReceipt, getReceipt);
  if (!receipt) return <ModalContentState state="missing" />;
  if (receipt.sessionId)
    return (
      <RemoteSession onExpand={onExpand} target={{ ...target, sessionId: receipt.sessionId }} />
    );
  if (receipt.status === 'rejected' || receipt.status === 'interrupted')
    return <ModalContentState state="failed" />;
  return (
    <ModalContentState
      state={
        availability.state === 'disabled' && availability.reason !== 'synchronizing'
          ? 'offline'
          : 'pending'
      }
    />
  );
}

function ModalContentState({
  state,
}: {
  state: 'missing' | 'loading' | 'error' | 'pending' | 'offline' | 'failed';
}) {
  const { t } = useTranslation();
  const connectionId = use(SheetConnectionContext);
  const desktopConnections = useBackendModule('desktopConnections');
  const { connection } = useDesktopConnection(connectionId);
  const header = useMemo(
    () => ({
      connectionName: connection?.name,
    }),
    [connection?.name],
  );

  return (
    <ModalHeaderContext value={header}>
      <ContentStack size="fill">
        <ModalHeader />
        <StateRegion placement="fill" spacing="wide">
          {state === 'loading' ? (
            <ContentState.Loading title={t('remoteAgent.connecting')} />
          ) : state === 'pending' ? (
            <ContentState.Loading title={t('desktopDispatch.pip.status.pending-confirm')} />
          ) : state === 'missing' ? (
            <ContentState.Empty title={t('desktopDispatch.modal.sessionUnavailable')} />
          ) : (
            <ContentState.Error
              primaryAction={
                state === 'offline' && connectionId
                  ? {
                      children: t('remoteAgent.reconnect'),
                      onPress: () => void desktopConnections.reconnect(connectionId),
                    }
                  : undefined
              }
              title={t(
                state === 'offline'
                  ? 'desktopDispatch.pip.status.offline'
                  : state === 'failed'
                    ? 'desktopDispatch.pip.status.failed'
                    : 'remoteAgent.loadFailed',
              )}
            />
          )}
        </StateRegion>
      </ContentStack>
    </ModalHeaderContext>
  );
}

function RemoteSession({
  onExpand,
  target,
}: {
  onExpand: (target: SessionTarget) => void;
  target: SessionTarget;
}) {
  const { t } = useTranslation();
  const { connectionId, sessionId } = target;
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const opened = useConversation({ source: source.ref, sessionId }, source);
  const conversation = useRemoteConversation(opened);
  const { snapshot } = conversation;
  const { agent, agents } = useResolvedConversationAgent(snapshot.agentId ?? target.agentId, false);
  const agentAvatarUri = useRemoteAgentAvatarUri(agent?.remoteAvatar, source.catalog);
  const { connection } = useDesktopConnection(connectionId);
  const identity = `session:${sessionId}`;

  const isRunningExecution = snapshot.executions.some(
    ({ state }) => state === 'running' || state === 'finalizing',
  );
  let status = t('desktopDispatch.modal.status.connected');
  let dotTone: ActivityDotTone = 'primary';
  let isRunning = false;
  if (availability.state === 'disabled') {
    status = t(
      availability.reason === 'synchronizing'
        ? 'remoteAgent.connecting'
        : 'remoteAgent.disconnected',
    );
    dotTone = 'muted';
  } else if (opened.isLoading) {
    status = t('remoteAgent.connecting');
    dotTone = 'muted';
  } else if (
    snapshot.interactions.some((interaction) => interaction.state === 'pending') ||
    snapshot.executions.some(
      ({ state }) => state === 'awaiting-approval' || state === 'awaiting-input',
    )
  ) {
    status = t('desktopDispatch.pip.status.awaiting-approval');
    dotTone = 'warning';
  } else if (isRunningExecution) {
    status = t('desktopDispatch.pip.status.running');
    isRunning = true;
  }

  const confirmedSessionId = opened.session?.ref.sessionId ?? sessionId;
  const agentId = agent?.id ?? target.agentId;
  const agentEmoji = agent?.emoji;
  const title = agent?.name || snapshot.title;
  const connectionName = connection?.name;
  const header = useMemo(
    () => ({
      agentEmoji,
      agentAvatarUri,
      title,
      connectionName,
      status,
      dotTone,
      isRunning,
      expandTarget: { connectionId, sessionId: confirmedSessionId, agentId },
      onExpand,
    }),
    [
      agentEmoji,
      agentAvatarUri,
      title,
      connectionName,
      status,
      dotTone,
      isRunning,
      connectionId,
      confirmedSessionId,
      agentId,
      onExpand,
    ],
  );
  return (
    <ModalHeaderContext value={header}>
      <RemoteConversationBody
        {...conversation}
        source={source}
        connectionId={connectionId}
        target={target}
        agent={agent}
        agents={agents}
        draftKey={remoteDraftKey(source, identity)}
        identity={identity}
        header={ModalHeader}
        headerPlacement="inline"
        surface="sheet"
      />
    </ModalHeaderContext>
  );
}

function ModalHeader({ selection }: { selection?: { selectedCount: number; onExit(): void } }) {
  const { t } = useTranslation();
  const {
    agentEmoji,
    agentAvatarUri,
    title,
    connectionName,
    status,
    dotTone,
    isRunning,
    expandTarget,
    onExpand,
  } = use(ModalHeaderContext);
  const displayTitle = title || t('desktopDispatch.modal.title');

  if (selection) {
    return (
      <Toolbar.Session
        title={t('common.selection.count', { count: selection.selectedCount })}
        selection={{
          closeLabel: t('common.cancel'),
          onExit: selection.onExit,
          testID: 'remote-session-modal-close',
        }}
      />
    );
  }
  return (
    <Toolbar.Session
      title={displayTitle}
      renderAvatar={(size) => (
        <AgentAvatar emoji={agentEmoji} name={displayTitle} uri={agentAvatarUri} size={size} />
      )}
      subtitle={connectionName}
      status={status}
      tone={dotTone}
      active={isRunning}
      expand={
        expandTarget && onExpand
          ? {
              label: t('desktopDispatch.modal.expand'),
              onPress: () => onExpand(expandTarget),
              testID: 'remote-session-modal-expand',
            }
          : undefined
      }
    />
  );
}
