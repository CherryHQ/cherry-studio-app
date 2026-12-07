import { BackgroundPressExclusion, ContentState } from '@cherrystudio/ui/components';
import { type ReactNode, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import {
  type ConversationHistoryView,
  type ConversationMessage,
  ConversationReadError,
  type ConversationSnapshot,
} from '@/frontend/appShell/conversation';
import { useConversationFeedbackHint } from '@/frontend/appShell/feedback';
import type { AiFailureRecoveryActions } from '@/frontend/components/AiFailure';
import { useComposerDeliveryReceipt } from '@/frontend/components/Composer';
import {
  MessageFailureRecoveryProvider,
  MessageFailureReportProvider,
  type MessageListItem,
} from '@/frontend/components/Message';
import type { AgentProtocol } from '@/shared/contracts/agent';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';

import { useChatEditing } from '../../context/ChatEditingProvider';
import { useContextCompaction } from '../../hooks/useContextCompaction';
import { useMessageCitationSources } from '../../hooks/useMessageCitationSources';
import { type PendingChatSend } from '../../runtime';
import { useChatShareSelectionActions } from '../../share/chatShareSelection';
import { useEndReadingWithConversation } from '../../voice/useMessageSpeech';
import { ChatTranscript } from './ChatTranscript';
import type { ChatTurnNavigator } from './chatTurns';
import { ChatComposerClearance } from './components/ChatComposerClearance';
import { type ChatDraftModelSetup, ChatDraftState } from './components/ChatDraftState';
import { ChatForkOriginDivider } from './components/ChatForkOriginDivider';
import { ChatMessageRow } from './components/ChatMessageRow';
import { ExpandedAnswerProvider } from './components/ExpandedAnswer';
import {
  AssistantMessageActionsProvider,
  useAssistantMessageActions,
  useAssistantMessageActionsState,
} from './context/AssistantMessageActionsProvider';
import { ChatMessageRowProvider } from './context/ChatMessageRowContext';
import { ChatSessionProvider } from './context/ChatSessionContext';
import { useConversationFeedback } from './hooks/useConversationFeedback';
import { shouldWaitForInitialHistoryLayout } from './hooks/useMessageListInitialRenderGate';
import { getTimestampMessageIds } from './messageTimestamps';
import { MessageTranslationProvider } from './translation/MessageTranslationProvider';

type ChatWorkspaceProps = {
  executionSource: 'local' | 'desktop';
  onQuoteTargetRestored?: (target: { dataKey: string; messageId: string }) => void;
  onQuoteWindowReady?: () => void;
  onQuoteTakeover?: () => void;
  turnNavigator?: ChatTurnNavigator;
  enteringUserMessageId?: string;
  pendingSend?: PendingChatSend;
  onPendingSendDisplayed: (userMessageId: string) => void;
  assistantAvatar?: null | string;
  assistantAvatarUri?: null | string;
  assistantEmoji?: string;
  assistantName?: string;
  isAssistantToolbarEnabled: boolean;
  isArtifactsDrawerEnabled?: boolean;
  artifactsMessages?: readonly MessageListItem[];
  contentBottomInset: number;
  contentTopInset?: number;
  draftModelSetup?: ChatDraftModelSetup;
  /** Copied message inside this Session that closes the inherited prefix. */
  forkBoundaryMessageId?: string;
  /** Direct source Session named by the fork-origin divider. */
  forkedFromSessionId?: string;
  keyboardOffset: number | undefined;
  feedbackHintBottomOffset?: SharedValue<number>;
  messageWindow: ConversationHistoryView;
  /** History and live rows already reconciled by the source; the workspace only presents them. */
  messages: readonly ConversationMessage[];
  snapshot: ConversationSnapshot;
  sessionId?: string;
  /** Remote reading aids use this stable source-owned namespace instead of local persistence. */
  readingAidScope?: string;
  /** Connected desktop host id when presenting a remote conversation. */
  connectionId?: string;
  /** Translation is enabled only when its source can identify a stable message origin. */
  isTranslationEnabled?: boolean;
  surface?: 'default' | 'sheet';
  renderUsage?: (message: MessageListItem) => ReactNode;
  compactableMessageId?: string;
  isCompactingContext?: boolean;
  onCompactContext?: (messageId: string) => ReturnType<AgentProtocol['compactContext']>;
  onStartNewChat?: () => void;
};

export function ChatWorkspace({
  executionSource,
  onQuoteTargetRestored,
  onQuoteWindowReady,
  onQuoteTakeover,
  turnNavigator,
  snapshot: live,
  messages: sourceMessages,
  enteringUserMessageId,
  pendingSend,
  onPendingSendDisplayed,
  assistantAvatar,
  assistantAvatarUri,
  assistantEmoji,
  assistantName,
  contentBottomInset,
  contentTopInset,
  draftModelSetup,
  forkBoundaryMessageId,
  forkedFromSessionId,
  keyboardOffset,
  feedbackHintBottomOffset,
  messageWindow,
  isAssistantToolbarEnabled,
  isArtifactsDrawerEnabled,
  artifactsMessages,
  sessionId,
  connectionId,
  isTranslationEnabled = false,
  readingAidScope,
  surface = 'default',
  renderUsage,
  compactableMessageId,
  isCompactingContext,
  onCompactContext,
  onStartNewChat,
}: ChatWorkspaceProps) {
  const { beginSelection } = useChatShareSelectionActions();
  const {
    dataKey,
    error,
    hasNewerMessages,
    initialScrollTarget,
    isLoadingInitial,
    isLoadingOlder,
    isLoadingNewer,
    isRefreshing,
    loadOlder,
    loadNewer,
    messages,
    returnToLatest,
    retry,
  } = messageWindow;
  const mergedMessages = useMessageCitationSources(
    sourceMessages,
    dataKey || `${executionSource}:${sessionId ?? 'draft'}`,
    messageWindow.readCitations,
    messageWindow.revision,
  );
  useConversationFeedbackHint(
    messageWindow.dataKey || sessionId || 'draft',
    live,
    feedbackHintBottomOffset,
  );
  const listKey = sessionId ?? pendingSend?.sessionId;
  const speechSource = useMemo(
    () =>
      sessionId
        ? connectionId
          ? ({ kind: 'desktop', connectionId, sessionId } as const)
          : ({ kind: 'local', sessionId } as const)
        : undefined,
    [connectionId, sessionId],
  );
  useEndReadingWithConversation(speechSource);
  const { t } = useTranslation();
  useComposerDeliveryReceipt(pendingSend, mergedMessages, onPendingSendDisplayed);
  const { editing } = useChatEditing();
  const projectedMessages = useMemo(() => {
    const projected = mergedMessages
      .filter((message) => message.display.role !== 'system')
      .map((message) => message.display);
    // A page around an older message is not the transcript's end.
    if (!pendingSend || hasNewerMessages) return projected;
    const [user, assistant] = pendingSend.messages;
    const userIndex = projected.findIndex((message) => message.id === user.id);
    const assistantIndex = projected.findIndex((message) => message.id === assistant.id);
    if (userIndex >= 0 && assistantIndex >= 0) return projected;
    const result = [...projected];
    if (userIndex >= 0) result.splice(userIndex + 1, 0, assistant);
    else if (assistantIndex >= 0) result.splice(assistantIndex, 0, user);
    else result.push(user, assistant);
    return result;
  }, [hasNewerMessages, mergedMessages, pendingSend]);
  const timestampMessageIds = useMemo(
    () => getTimestampMessageIds(projectedMessages),
    [projectedMessages],
  );
  const latestProjectedMessage = projectedMessages.at(-1);
  const disclaimerMessageId =
    !hasNewerMessages &&
    latestProjectedMessage?.role === 'assistant' &&
    (latestProjectedMessage.status === 'success' || latestProjectedMessage.status === 'paused')
      ? latestProjectedMessage.id
      : undefined;
  // Pagination may not have loaded the persisted boundary yet. Rendering no
  // divider is more accurate than attaching it to the current page edge.
  const forkBoundaryIndex =
    forkBoundaryMessageId && forkedFromSessionId
      ? projectedMessages.findIndex((message) => message.id === forkBoundaryMessageId)
      : -1;
  const forkBoundary = forkBoundaryIndex >= 0 ? projectedMessages[forkBoundaryIndex] : undefined;
  const hasForkBoundary = Boolean(forkBoundary);
  const forkBoundaryCreatedAt = forkBoundary?.createdAt;
  // The divider keeps its item while messages stream, so its row does not re-render.
  const forkOriginItem = useMemo(
    () =>
      hasForkBoundary && forkedFromSessionId
        ? ({
            createdAt: forkBoundaryCreatedAt,
            data: {},
            id: `fork-origin:${sessionId}`,
            role: 'system',
            status: 'success',
            systemEvent: { sourceSessionId: forkedFromSessionId, type: 'fork-origin' },
          } satisfies MessageListItem)
        : undefined,
    [forkBoundaryCreatedAt, forkedFromSessionId, hasForkBoundary, sessionId],
  );
  const listMessages = useMemo(
    () =>
      forkOriginItem
        ? [
            ...projectedMessages.slice(0, forkBoundaryIndex + 1),
            forkOriginItem,
            ...projectedMessages.slice(forkBoundaryIndex + 1),
          ]
        : projectedMessages,
    [forkBoundaryIndex, forkOriginItem, projectedMessages],
  );
  const reportMessage = useConversationFeedback({
    executionSource,
    messages: listMessages,
    sessionId: listKey,
    snapshot: live,
  });
  const assistantPresentation = useMemo(
    () => ({
      avatar: assistantAvatar,
      avatarUri: assistantAvatarUri,
      emoji: assistantEmoji,
      name: assistantName?.trim() || t('chat.backgroundReply.assistant'),
    }),
    [assistantAvatar, assistantAvatarUri, assistantEmoji, assistantName, t],
  );
  // Row-specific conversation state (tools, attachments, timestamps) reaches
  // each row through its keyed subscription, so this renderer and `extraData`
  // change only with list-wide presentation.
  const renderChatMessage = useCallback(
    (message: MessageListItem) => {
      if (message.role === 'system') {
        return message.systemEvent?.type === 'fork-origin' ? (
          <ChatForkOriginDivider sourceSessionId={message.systemEvent.sourceSessionId} />
        ) : null;
      }

      return (
        <ChatMessageRow
          assistantPresentation={assistantPresentation}
          isMessageActionsEnabled={isAssistantToolbarEnabled}
          message={message}
          renderUsage={renderUsage}
        />
      );
    },
    [assistantPresentation, isAssistantToolbarEnabled, renderUsage],
  );
  const messageListExtraData = useMemo(
    () => ({
      assistantPresentation,
      isAssistantToolbarEnabled,
      renderUsage,
    }),
    [assistantPresentation, isAssistantToolbarEnabled, renderUsage],
  );
  const requiresInitialHistoryLayout =
    typeof initialScrollTarget === 'object' ||
    (Boolean(sessionId) &&
      !pendingSend?.isNewSession &&
      shouldWaitForInitialHistoryLayout({
        hasHistoryBeforeActiveTurn: live.hasHistoryBeforeExecution,
        isLoadingInitial,
        messageCount: messages.length,
      }));

  if (!sessionId && listMessages.length === 0) {
    return (
      <ChatDraftState
        assistantAvatar={assistantAvatar}
        assistantAvatarUri={assistantAvatarUri}
        assistantEmoji={assistantEmoji}
        assistantName={assistantName}
        contentBottomInset={contentBottomInset}
        modelSetup={draftModelSetup}
      />
    );
  }

  const canRetryHistory = Boolean(
    error && !(error instanceof ConversationReadError && error.failure.retry === 'none'),
  );
  const historyErrorTitle = error
    ? t(
        (error instanceof DataApiError && error.code === ErrorCode.NOT_FOUND) ||
          (error instanceof ConversationReadError && error.failure.code === 'not-found')
          ? 'chat.history.messageUnavailable'
          : 'chat.history.loadFailed',
      )
    : undefined;

  if (error && !isLoadingInitial && listMessages.length === 0) {
    return (
      <ChatComposerClearance className="flex-1">
        <View className="flex-1 justify-center px-8 py-16">
          <BackgroundPressExclusion>
            <ContentState.Error
              primaryAction={
                canRetryHistory
                  ? { children: t('agent.actions.retry'), onPress: () => void retry() }
                  : undefined
              }
              secondaryAction={
                returnToLatest
                  ? {
                      children: t('chat.history.returnToLatest'),
                      onPress: returnToLatest,
                    }
                  : undefined
              }
              title={historyErrorTitle!}
            />
          </BackgroundPressExclusion>
        </View>
      </ChatComposerClearance>
    );
  }

  return (
    // No background of its own: the screen paints it, and a layer reaching over the composer leaves
    // the composer visible beneath it.
    <View className="flex-1" onTouchStart={onQuoteTakeover}>
      <MessageTranslationProvider
        isEnabled={isTranslationEnabled}
        readingAidScope={readingAidScope}
        sessionId={listKey ?? ''}
        messages={mergedMessages}
      >
        <AssistantMessageActionsProvider
          key={`assistant-actions-${listKey}`}
          assistantName={assistantPresentation.name}
          isAssistantToolbarEnabled={isAssistantToolbarEnabled}
          onShare={beginSelection}
          sessionId={sessionId}
          speechSource={speechSource}
          snapshot={live}
          messages={mergedMessages}
        >
          <ChatMessageRowProvider
            breakAfterMessageId={forkBoundary?.id}
            disclaimerMessageId={disclaimerMessageId}
            editingMessageId={editing?.messageId}
            messages={mergedMessages}
            timestampMessageIds={timestampMessageIds}
          >
            <ChatSessionProvider value={sessionId}>
              <MessageFailureReportProvider onReport={reportMessage}>
                <ChatFailureRecovery
                  compactableMessageId={compactableMessageId}
                  isCompactingContext={isCompactingContext}
                  onCompactContext={onCompactContext}
                  onStartNewChat={onStartNewChat}
                  retryAvailable={
                    mergedMessages.find((item) => item.key === compactableMessageId)?.actions.retry
                      ?.availability.state === 'enabled'
                  }
                >
                  <ExpandedAnswerProvider messages={listMessages} renderUsage={renderUsage}>
                    <ChatTranscript
                      artifactsMessages={artifactsMessages}
                      artifactsSessionId={
                        executionSource === 'local' &&
                        surface === 'default' &&
                        isArtifactsDrawerEnabled
                          ? sessionId
                          : undefined
                      }
                      onTargetRestored={onQuoteTargetRestored}
                      onReady={onQuoteWindowReady}
                      surface={surface}
                      turnNavigator={editing ? undefined : turnNavigator}
                      requiresInitialLayout={requiresInitialHistoryLayout}
                      historyErrorTitle={!isLoadingInitial ? historyErrorTitle : undefined}
                      isLoadingMore={isLoadingOlder || isLoadingNewer}
                      isRetryingHistory={isRefreshing}
                      onRetryHistory={canRetryHistory ? () => void retry() : undefined}
                      contentBottomInset={contentBottomInset}
                      contentTopInset={contentTopInset}
                      // A draft window has no Session yet and reports an empty key. Keying the
                      // first send by its pending Session keeps the list on one dataset across
                      // the draft-to-Session handoff instead of starting as a keyless list.
                      dataKey={dataKey || listKey}
                      enteringMessageId={enteringUserMessageId ?? live.enteringMessageKey}
                      extraData={messageListExtraData}
                      initialLayoutReady={!requiresInitialHistoryLayout || !isLoadingInitial}
                      initialScrollTarget={initialScrollTarget}
                      hasNewerMessages={hasNewerMessages}
                      hasOlderMessages={
                        messageWindow.hasUnfetchedOlderMessages ?? messageWindow.hasOlderMessages
                      }
                      hiddenUserTurnCount={messageWindow.hiddenUserTurnCount ?? 0}
                      keyboardOffset={keyboardOffset}
                      // ChatScreen owns background presses so blur also ends composer editing.
                      keyboardShouldPersistTaps="always"
                      messages={listMessages}
                      onLoadOlder={loadOlder}
                      onLoadNewer={loadNewer}
                      onReturnToLatest={returnToLatest}
                      renderMessage={renderChatMessage}
                    />
                  </ExpandedAnswerProvider>
                </ChatFailureRecovery>
              </MessageFailureReportProvider>
            </ChatSessionProvider>
          </ChatMessageRowProvider>
        </AssistantMessageActionsProvider>
      </MessageTranslationProvider>
    </View>
  );
}

function ChatFailureRecovery({
  children,
  compactableMessageId,
  isCompactingContext,
  onCompactContext,
  onStartNewChat,
  retryAvailable,
}: Pick<
  ChatWorkspaceProps,
  'compactableMessageId' | 'isCompactingContext' | 'onCompactContext' | 'onStartNewChat'
> & {
  children: ReactNode;
  retryAvailable: boolean;
}) {
  const { isRetryDisabled, retryableMessageIds } = useAssistantMessageActionsState();
  const { retryAssistantMessage } = useAssistantMessageActions();
  const { compact, isCompacting } = useContextCompaction();
  const disabled = isRetryDisabled || isCompactingContext;
  const getRecovery = useCallback(
    (messageId: string): AiFailureRecoveryActions | undefined => {
      const canCompact = onCompactContext && compactableMessageId === messageId;
      if (!canCompact && !onStartNewChat) return undefined;
      const retry = retryAvailable && retryableMessageIds.has(messageId) && retryAssistantMessage;
      return {
        disabled,
        onStartNewChat,
        compactRetries: Boolean(retry),
        isCompacting: canCompact && isCompacting,
        onCompactAndRetry: canCompact
          ? async () => {
              if (disabled) return;
              const action = () => onCompactContext(messageId);
              if (retry) {
                await retry({
                  messageId,
                  compactBeforeRetry: async (applyRetry) => {
                    await compact(action, applyRetry);
                  },
                });
              } else await compact(action);
            }
          : undefined,
      };
    },
    [
      compact,
      compactableMessageId,
      disabled,
      isCompacting,
      onCompactContext,
      onStartNewChat,
      retryAssistantMessage,
      retryAvailable,
      retryableMessageIds,
    ],
  );
  return (
    <MessageFailureRecoveryProvider getRecovery={getRecovery}>
      {children}
    </MessageFailureRecoveryProvider>
  );
}
