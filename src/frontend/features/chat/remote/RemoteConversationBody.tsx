import {
  Composer,
  composerContentGap,
  ContentState,
  getComposerBottomPadding,
  getComposerKeyboardStickyOffset,
} from '@cherrystudio/ui/components';
import { router, useIsFocused, useIsPreview } from 'expo-router';
import { type ComponentProps, memo, type ReactNode, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  type AgentRef,
  type AgentSummary,
  type ConversationMessage,
  type WorkspaceSummary,
  type useConversationAgents,
  useConversationSourceState,
  useConversationWorkspaces,
} from '@/frontend/appShell/conversation';
import {
  clearActiveRemoteDraft,
  type DraftId,
  type PendingRemoteSubmission,
  type RemoteDraftHandoff,
  type RemoteConversationSource,
  type useConversation,
  useConversationDraft,
  useConversationHistory,
  useConversationSnapshot,
  readActiveRemoteDraft,
  readRemoteDraft,
  useRemoteAgentAvatarUri,
  useRemoteDraftModel,
  useRemoteDraftPersistence,
  writeActiveRemoteDraft,
} from '@/frontend/appShell/conversation/remote';
import type { RemoteChatTarget } from '@/frontend/appShell/navigation/chat';
import { useNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import {
  ComposerDismissArea,
  ComposerDropArea,
  ComposerSessionProvider,
  getComposerExtraBottomOffset,
  useComposerActions,
  useComposerDraftSelector,
} from '@/frontend/components/Composer';
import { ConversationStatus } from '@/frontend/components/ConversationStatus';
import type { MessageListItem } from '@/frontend/components/Message';
import { useBackendModule } from '@/frontend/data';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

import { ChatScreenFrame } from '../components/ChatScreenFrame';
import {
  ChatComposerClearance,
  ChatWorkspace,
  RemoteAssistantMessageUsage,
} from '../components/ChatWorkspace';
import { ConversationInteractionHost } from '../components/ConversationInteractionDock';
import { FullScreenLayerHost } from '../components/FullScreenLayer';
import { type PendingChatSend } from '../runtime';
import { createPendingChatMessages } from '../runtime/agentMessageProjection';
import { ChatShareComposerGuard, ChatShareSelectionControls } from '../share/ChatShareControls';
import { ChatShareSelectionProvider } from '../share/ChatShareSelectionProvider';
import {
  advanceConversationPresenter,
  type ConversationPresenterState,
  INITIAL_CONVERSATION_PRESENTER_STATE,
  type TerminalRowCache,
} from './ConversationPresenter';
import { remoteChatShareTarget } from './remoteChatShareTarget';
import { RemoteComposer } from './RemoteComposer';
import { useRemoteChatTurns } from './useRemoteChatTurns';

const PREVIEW_CONTENT_BOTTOM_INSET = 12;

const renderRemoteUsage = (message: MessageListItem) => (
  <RemoteAssistantMessageUsage message={message} />
);
const ignorePending = () => {};

function extractPendingText(parts: PendingRemoteSubmission['input']['parts']): string {
  return parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
    .trim();
}

function extractMessageText(message: ConversationMessage): string {
  return (message.display.data?.parts ?? [])
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
    .trim();
}

function matchesPendingUserMessage(
  message: ConversationMessage | undefined,
  pending: PendingRemoteSubmission,
): boolean {
  if (!message || message.display.role !== 'user') return false;
  if (pending.userMessageId) return message.key === pending.userMessageId;
  const pendingFiles = pending.input.parts.filter((part) => part.type === 'file').length;
  const messageFiles = (message.display.data?.parts ?? []).filter(
    (part) => part.type === 'file',
  ).length;
  return (
    extractMessageText(message) === extractPendingText(pending.input.parts) &&
    messageFiles === pendingFiles
  );
}

export function isPendingRemoteSubmissionVisible(
  pending: PendingRemoteSubmission | undefined,
  messages: readonly ConversationMessage[],
): boolean {
  if (!pending) return false;
  if (pending.userMessageId) {
    return messages.some((message) => message.key === pending.userMessageId);
  }
  const tail = messages.at(-1);
  if (matchesPendingUserMessage(tail, pending)) return true;
  if (tail?.display.role === 'assistant' && tail.state === 'streaming') {
    return matchesPendingUserMessage(messages.at(-2), pending);
  }
  return false;
}

export function matchesRemoteWorkspace(
  item: WorkspaceSummary,
  selected: WorkspaceSummary | undefined,
): boolean {
  if (!selected) return false;
  if (selected.kind === 'system') return item.kind === 'system';
  return item.kind !== 'system' && item.id === selected.id;
}

type RemotePresentationState = {
  session: ReturnType<typeof useConversation>['session'];
  snapshot: ReturnType<typeof useConversationSnapshot>;
  historyMessages: ReturnType<typeof useConversationHistory>['messages'];
  installedVersion: ReturnType<typeof useConversationHistory>['installedVersion'];
  hasNewerMessages: boolean;
  state: ConversationPresenterState;
  messages: readonly ConversationMessage[];
  terminalRows: TerminalRowCache;
};

export function useRemoteConversation(opened: ReturnType<typeof useConversation>) {
  const snapshot = useConversationSnapshot(opened.session);
  const turns = useRemoteChatTurns(opened.session, snapshot.historyVersion);
  const history = useConversationHistory(opened.session, snapshot.historyVersion, turns.navigation);

  // The presenter retains live rows until the desktop's history revision installs them.
  // Transitions are computed purely via advanceConversationPresenter so concurrent/StrictMode
  // aborted renders never mutate committed presenter state.
  const [presentation, setPresentation] = useState<RemotePresentationState>(() => {
    const terminalRows: TerminalRowCache = new WeakMap();
    const initial = advanceConversationPresenter(
      INITIAL_CONVERSATION_PRESENTER_STATE,
      snapshot,
      history.messages,
      history.installedVersion,
      history.hasNewerMessages,
      terminalRows,
    );
    return {
      session: opened.session,
      snapshot,
      historyMessages: history.messages,
      installedVersion: history.installedVersion,
      hasNewerMessages: history.hasNewerMessages,
      state: initial.state,
      messages: initial.messages,
      terminalRows,
    };
  });
  let current = presentation;
  if (
    current.session !== opened.session ||
    current.snapshot !== snapshot ||
    current.historyMessages !== history.messages ||
    current.installedVersion !== history.installedVersion ||
    current.hasNewerMessages !== history.hasNewerMessages
  ) {
    const sameSession = current.session === opened.session;
    const terminalRows: TerminalRowCache = sameSession ? current.terminalRows : new WeakMap();
    const next = advanceConversationPresenter(
      sameSession ? current.state : INITIAL_CONVERSATION_PRESENTER_STATE,
      snapshot,
      history.messages,
      history.installedVersion,
      history.hasNewerMessages,
      terminalRows,
    );
    current = {
      session: opened.session,
      snapshot,
      historyMessages: history.messages,
      installedVersion: history.installedVersion,
      hasNewerMessages: history.hasNewerMessages,
      state: next.state,
      messages: next.messages,
      terminalRows,
    };
    setPresentation(current);
  }
  return { opened, snapshot, turns, history, messages: current.messages };
}

export function RemoteConversationBody({
  source,
  connectionId,
  target,
  opened,
  snapshot,
  turns,
  history,
  messages,
  agent,
  draftId,
  draftKey,
  identity,
  onSessionCreated,
  agents,
  header,
  headerPlacement,
  surface = 'default',
}: ReturnType<typeof useRemoteConversation> &
  Pick<ComponentProps<typeof ChatScreenFrame>, 'header' | 'headerPlacement'> & {
    source: RemoteConversationSource;
    connectionId?: string;
    target: RemoteChatTarget;
    agent?: AgentSummary;
    draftId?: DraftId;
    draftKey: string;
    identity: string;
    onSessionCreated?(created: RemoteDraftHandoff): boolean;
    agents: ReturnType<typeof useConversationAgents>;
    surface?: 'default' | 'sheet';
  }) {
  const isSheet = surface === 'sheet';
  const assistantAvatarUri = useRemoteAgentAvatarUri(agent?.remoteAvatar, source.catalog);
  const isPreview = useIsPreview();
  const isFocused = useIsFocused() && !isPreview;
  const { availability } = useConversationSourceState();
  const desktopConnections = useBackendModule('desktopConnections');
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const dockClearance = useNavigationDockClearance();
  const extraBottomOffset = getComposerExtraBottomOffset(bottom, dockClearance);
  const sheetKeyboardTracking = useSharedValue(false);
  const composerHeight = useSharedValue(0);
  const setComposerHeight = useCallback(
    (height: number) => composerHeight.set(height),
    [composerHeight],
  );
  const session = opened.session;
  const shareTarget = useMemo(
    () => (session ? remoteChatShareTarget(session) : undefined),
    [session],
  );
  const existing = Boolean(target.sessionId);
  const activeDraftId = existing ? undefined : draftId;
  const workspaces = useConversationWorkspaces(agent?.ref);
  const [workspaceSelection, setWorkspaceSelection] = useState<{
    agentRef?: AgentRef;
    workspace?: WorkspaceSummary;
  }>(() => ({ agentRef: agent?.ref }));
  if (workspaceSelection.agentRef !== agent?.ref) {
    setWorkspaceSelection({ agentRef: agent?.ref, workspace: undefined });
  }
  const selectedAgentWorkspace =
    workspaceSelection.agentRef === agent?.ref ? workspaceSelection.workspace : undefined;
  const selectedWorkspace = existing
    ? workspaces.items.find((item) => item.kind !== 'system' && item.id === snapshot.workspaceId)
    : (workspaces.items.find((item) => matchesRemoteWorkspace(item, selectedAgentWorkspace)) ??
      (!selectedAgentWorkspace
        ? workspaces.items.find((item) => item.kind === 'system')
        : undefined));
  const selectWorkspace = useCallback(
    (workspace: WorkspaceSummary) => setWorkspaceSelection({ agentRef: agent?.ref, workspace }),
    [agent?.ref],
  );
  const [composerAgentKey, setComposerAgentKey] = useState<{
    agentRef?: AgentRef;
    generation: number;
  }>(() => ({ agentRef: agent?.ref, generation: 0 }));
  let composerGeneration = composerAgentKey.generation;
  if (agent?.ref && composerAgentKey.agentRef !== agent.ref) {
    composerGeneration = composerAgentKey.agentRef
      ? composerAgentKey.generation + 1
      : composerAgentKey.generation;
    setComposerAgentKey({ agentRef: agent.ref, generation: composerGeneration });
  }
  const modelSelection = useRemoteDraftModel(draftKey, activeDraftId ? agent?.id : undefined);
  const draft = useConversationDraft(
    agent?.ref,
    selectedWorkspace?.ref,
    activeDraftId,
    modelSelection.model,
  );
  const activePending = existing ? snapshot.pendingSubmission : draft.state?.pendingSubmission;
  const pendingAlreadyVisible = isPendingRemoteSubmissionVisible(activePending, messages);
  const pendingSend = useMemo<PendingChatSend | undefined>(() => {
    if (!activePending || pendingAlreadyVisible) return undefined;
    return {
      sessionId: target.sessionId ?? activeDraftId ?? identity,
      isNewSession: !existing,
      messages: createPendingChatMessages({
        parts: activePending.input.parts,
        userMessageId: activePending.userMessageId ?? `remote-pending-user:${activePending.id}`,
        assistantMessageId: `remote-pending-assistant:${activePending.id}`,
      }),
    };
  }, [activeDraftId, activePending, existing, identity, pendingAlreadyVisible, target.sessionId]);
  const preparation = existing
    ? snapshot.attachmentPreparation
    : draft.state?.attachmentPreparation;
  const inputAllowsAttachments =
    (existing ? snapshot.actions.inputPolicy : draft.state?.inputPolicy)?.attachments === true;
  const supportsAttachments = inputAllowsAttachments && Boolean(preparation);
  const hasAgentsError = hasRemoteDraftAgentsError(existing, agents.isError, Boolean(agent));
  const hasNoAgents = !existing && agents.isSuccess && !agents.items.length;
  const hasComposer = !isPreview && !opened.error && !hasAgentsError && !hasNoAgents;
  const contentBottomInset = hasComposer ? composerContentGap : PREVIEW_CONTENT_BOTTOM_INSET;
  const keyboardOffset = isSheet
    ? undefined
    : hasComposer
      ? getComposerKeyboardStickyOffset(bottom) + extraBottomOffset
      : 0;
  const conversationStatus = useMemo(
    () => (
      <ConversationStatus
        availability={availability}
        onRepair={() => router.push('/settings/device-connections')}
        onReconnect={connectionId ? () => desktopConnections.reconnect(connectionId) : undefined}
        onOpenDeviceSettings={
          connectionId
            ? () =>
                router.push({
                  pathname: '/settings/device-connections/[connectionId]',
                  params: { connectionId },
                })
            : undefined
        }
      />
    ),
    [availability, connectionId, desktopConnections],
  );
  const { freshness, interactions, failedInteractionResponses } = snapshot;
  const interactionSnapshot = useMemo(
    () => ({ freshness, interactions, failedInteractionResponses }),
    [freshness, interactions, failedInteractionResponses],
  );
  const composerDockProps = useMemo<
    ComponentProps<typeof ConversationInteractionHost>['composerDockProps']
  >(
    () => ({
      backgroundClassName: isSheet || isLiquidGlassAvailable ? undefined : 'bg-chat-background',
      ...(isSheet ? { extraBottomOffset: 0, keyboardTracking: sheetKeyboardTracking } : {}),
      layoutMode: 'expandable-overlay',
      onHeightChange: setComposerHeight,
    }),
    [isSheet, setComposerHeight, sheetKeyboardTracking],
  );
  const { items, isLoading, isError, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } =
    workspaces;
  const workspaceCatalog = useMemo(
    () => ({ items, isLoading, isError, refetch, hasNextPage, isFetchingNextPage, fetchNextPage }),
    [items, isLoading, isError, refetch, hasNextPage, isFetchingNextPage, fetchNextPage],
  );
  const cancel = snapshot.executions.find(
    (execution) => execution.cancel?.availability.state === 'enabled',
  )?.cancel;

  return (
    <ChatScreenFrame header={header} headerPlacement={headerPlacement} surface={surface}>
      <ChatShareSelectionProvider target={shareTarget} messages={messages}>
        <ComposerSessionProvider
          key={`${source.scope}:${identity}`}
          initialDraft={() => readRemoteDraft(draftKey)}
          isFocused={isFocused}
        >
          <RemoteDraftPersistence
            draftKey={draftKey}
            source={source}
            activeDraftId={activeDraftId}
            agentId={target.agentId ?? agent?.id}
          />
          <ComposerDropArea enabled={hasComposer && supportsAttachments}>
            <FullScreenLayerHost>
              {/* Native background taps yield to scrolling and excluded message content. */}
              <ComposerDismissArea disabled={!hasComposer} testID="chat-background">
                {opened.error ? (
                  <ChatComposerClearance className="flex-1">
                    <View className="flex-1 justify-center px-8 py-16">
                      <ContentState.Error
                        prominence="prominent"
                        title={t('remoteAgent.loadFailed')}
                        primaryAction={{ children: t('common.retry'), onPress: opened.retry }}
                      />
                    </View>
                  </ChatComposerClearance>
                ) : hasAgentsError ? (
                  <ChatComposerClearance className="flex-1">
                    <View className="flex-1 justify-center px-8 py-16">
                      <ContentState.Error
                        prominence="prominent"
                        title={t('remoteAgent.loadFailed')}
                        primaryAction={{
                          children: t('common.retry'),
                          onPress: () => void agents.refetch(),
                        }}
                      />
                    </View>
                  </ChatComposerClearance>
                ) : hasNoAgents ? (
                  <ChatComposerClearance className="flex-1">
                    <View className="flex-1 justify-center px-8 py-16">
                      <ContentState.Empty title={t('remoteAgent.noAgents')} />
                    </View>
                  </ChatComposerClearance>
                ) : existing && opened.isLoading && !opened.session ? (
                  <ChatComposerClearance className="flex-1">
                    <View className="flex-1 justify-center px-8 py-16">
                      <ContentState.Loading title={t('chat.history.loading')} />
                    </View>
                  </ChatComposerClearance>
                ) : (
                  <ChatWorkspace
                    executionSource="desktop"
                    contentTopInset={headerPlacement === 'inline' ? 0 : undefined}
                    surface={surface}
                    turnNavigator={turns.navigator}
                    isTranslationEnabled={Boolean(opened.session?.readingAidScope)}
                    readingAidScope={opened.session?.readingAidScope}
                    feedbackHintBottomOffset={composerHeight}
                    renderUsage={renderRemoteUsage}
                    messages={messages}
                    snapshot={snapshot}
                    messageWindow={history}
                    connectionId={connectionId}
                    sessionId={target.sessionId}
                    assistantAvatarUri={assistantAvatarUri}
                    assistantEmoji={agent?.emoji}
                    assistantName={agent?.name}
                    isAssistantToolbarEnabled={!isPreview}
                    contentBottomInset={contentBottomInset}
                    keyboardOffset={keyboardOffset}
                    pendingSend={pendingSend}
                    onPendingSendDisplayed={ignorePending}
                  />
                )}
              </ComposerDismissArea>
            </FullScreenLayerHost>
            {!hasComposer && availability.state !== 'enabled' ? (
              <View style={{ paddingBottom: isSheet ? bottom : extraBottomOffset }}>
                {conversationStatus}
              </View>
            ) : null}
            {hasComposer ? (
              <ChatShareComposerGuard>
                <RemoteConversationComposerDock
                  composerDockProps={composerDockProps}
                  isSheet={isSheet}
                  sessionId={target.sessionId}
                  interactionSnapshot={interactionSnapshot}
                  bottom={bottom}
                  conversationStatus={conversationStatus}
                  composerKey={existing ? 'session' : composerGeneration}
                  hasSession={Boolean(session)}
                  workspaceId={snapshot.workspaceId}
                  workspaceKind={snapshot.workspaceKind}
                  send={existing ? snapshot.actions.send : undefined}
                  cancel={cancel}
                  undelivered={existing ? snapshot.undelivered : draft.state?.undelivered}
                  upload={existing ? snapshot.upload : draft.state?.upload}
                  preparation={preparation}
                  draftId={activeDraftId}
                  draftKey={draftKey}
                  agent={agent}
                  selectedModel={modelSelection.model}
                  setModel={modelSelection.setModel}
                  draftState={draft.state}
                  draftError={Boolean(draft.error)}
                  workspaces={workspaceCatalog}
                  workspaceProgress={workspaces.data}
                  selectedWorkspace={selectedWorkspace}
                  supportsAttachments={supportsAttachments}
                  onSelectWorkspace={selectWorkspace}
                  onSessionCreated={onSessionCreated}
                />
              </ChatShareComposerGuard>
            ) : null}
            <ChatShareSelectionControls />
          </ComposerDropArea>
        </ComposerSessionProvider>
      </ChatShareSelectionProvider>
    </ChatScreenFrame>
  );
}

function RemoteDraftPersistence({
  draftKey,
  source,
  activeDraftId,
  agentId,
}: {
  draftKey: string;
  source: RemoteConversationSource;
  activeDraftId?: DraftId;
  agentId?: string;
}) {
  const { getState } = useComposerActions();
  const text = useComposerDraftSelector((draft) => draft);
  const persistenceOptions = useMemo(
    () => ({
      getLatestText: () => getState().draft,
      onPersist: (_: string, savedText: string) => {
        if (!activeDraftId) return;
        if (savedText.length > 0) {
          const saved = readActiveRemoteDraft(source);
          const resolvedAgentId =
            agentId ?? (saved?.draftId === activeDraftId ? saved.agentId : undefined);
          writeActiveRemoteDraft(source, {
            draftId: activeDraftId,
            ...(resolvedAgentId ? { agentId: resolvedAgentId } : {}),
          });
        } else {
          clearActiveRemoteDraft(source, activeDraftId);
        }
      },
    }),
    [activeDraftId, agentId, getState, source],
  );
  useRemoteDraftPersistence(draftKey, text, persistenceOptions);
  return null;
}

/** Keep cached resolved Agents usable on drafts even when a subsequent catalog refresh fails. */
export function hasRemoteDraftAgentsError(
  existing: boolean,
  isError: boolean,
  hasResolvedAgent: boolean,
) {
  return !existing && isError && !hasResolvedAgent;
}

const RemoteConversationComposerDock = memo(function RemoteConversationComposerDock({
  bottom,
  composerDockProps,
  composerKey,
  conversationStatus,
  interactionSnapshot,
  isSheet,
  sessionId,
  ...composerProps
}: ComponentProps<typeof RemoteComposer> &
  Pick<
    ComponentProps<typeof ConversationInteractionHost>,
    'composerDockProps' | 'isSheet' | 'sessionId'
  > & {
    bottom: number;
    composerKey: string | number;
    conversationStatus: ReactNode;
    interactionSnapshot: ComponentProps<typeof ConversationInteractionHost>['snapshot'];
  }) {
  return (
    <ConversationInteractionHost
      composerDockProps={composerDockProps}
      isSheet={isSheet}
      sessionId={sessionId}
      snapshot={interactionSnapshot}
    >
      <View pointerEvents="box-none">
        {isSheet ? (
          <View
            className="absolute -inset-x-4 top-6 bg-background dark:bg-popover"
            pointerEvents="none"
            style={{ bottom: -getComposerBottomPadding(bottom) }}
          >
            <View className="absolute inset-0 dark:bg-secondary" />
          </View>
        ) : null}
        <Composer.ExpansionMeasure>{conversationStatus}</Composer.ExpansionMeasure>
        {/* Agent-scoped workspace controls reset on agent switch; initial hydration stays mounted. */}
        <RemoteComposer key={composerKey} {...composerProps} />
      </View>
    </ConversationInteractionHost>
  );
});
