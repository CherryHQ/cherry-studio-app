import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import {
  Composer,
  BackgroundPressExclusion,
  ContentState,
  MessageFooter,
} from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { type ReactNode, useCallback, useMemo, useSyncExternalStore } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import {
  type ConversationHistoryView,
  type ConversationMessage,
  ConversationReadError,
  type ConversationSnapshot,
  type ConversationSourceRef,
} from '@/frontend/appShell/conversation';
import { useConversationFeedbackHint } from '@/frontend/appShell/feedback';
import { useConversationHaptics } from '@/frontend/appShell/haptics';
import { useSidebarPresence } from '@/frontend/appShell/sidebar';
import { useComposerDeliveryReceipt } from '@/frontend/components/Composer';
import { MessageFailureReportProvider, type MessageListItem } from '@/frontend/components/Message';
import { usePreference } from '@/frontend/data/hooks';
import { usePublishChatMirrorActivity } from '@/frontend/hooks/useChatMirrorActivity';
import {
  isAssistantMessageWaiting,
  useCherryIpMessageState,
} from '@/frontend/hooks/useCherryIpMessageState';
import { useI18n } from '@/frontend/i18n';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';

import {
  type ChatSubscriptionModelSource,
  getSubscriptionPromptMessageId,
} from '../../chatSubscriptionRecovery';
import { useChatEditing } from '../../context/ChatEditingProvider';
import { useMessageCitationSources } from '../../hooks/useMessageCitationSources';
import { type PendingChatSend } from '../../runtime';
import { useChatShareSelectionActions } from '../../share/chatShareSelection';
import { useEndReadingWithConversation } from '../../voice/useMessageSpeech';
import type { ChatTurnNavigator } from './chatTurns';
import { type ChatDraftModelSetup, ChatDraftState } from './components/ChatDraftState';
import { ChatForkOriginDivider } from './components/ChatForkOriginDivider';
import { ChatMessageRow } from './components/ChatMessageRow';
import { ChatTranscript } from './components/ChatTranscript';
import { ExpandedAnswerProvider } from './components/ExpandedAnswerProvider';
import { AssistantMessageActionsProvider } from './context/AssistantMessageActionsProvider';
import { ChatMessageBlocks } from './context/ChatMessageBlocks';
import { ChatMessageRowProvider } from './context/ChatMessageRowContext';
import { ChatSessionProvider } from './context/ChatSessionContext';
import {
  useConversationFeedback,
  useConversationFeedbackSource,
} from './hooks/useConversationFeedback';
import { shouldWaitForInitialHistoryLayout } from './hooks/useMessageListInitialRenderGate';
import { getTimestampMessageIds } from './messageTimestamps';
import { MessageTranslationProvider } from './translation/MessageTranslationProvider';

const getNoModelChoice = () => undefined;
const subscribeToNoModelChoice = () => () => {};

type ChatWorkspaceProps = {
  subscriptionModelSource?: ChatSubscriptionModelSource;
  executionSource: ConversationSourceRef['kind'];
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
};

// Keep focus, foreground route and sidebar subscriptions out of the transcript render path.
function ConversationObservers({
  conversationKey,
  executionSource,
  feedbackHintBottomOffset,
  sessionId,
  snapshot,
}: Pick<
  ChatWorkspaceProps,
  'executionSource' | 'feedbackHintBottomOffset' | 'sessionId' | 'snapshot'
> & { conversationKey: string }) {
  const sidebarPresence = useSidebarPresence();
  useConversationHaptics(conversationKey, snapshot, sidebarPresence);
  useConversationFeedbackHint(conversationKey, snapshot, feedbackHintBottomOffset);
  useConversationFeedbackSource({ executionSource, sessionId, snapshot });
  return null;
}

export function ChatWorkspace({
  executionSource,
  subscriptionModelSource,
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
    messageWindow.citationRetryRevision,
  );
  const conversationKey = messageWindow.dataKey || sessionId || 'draft';
  const listKey = sessionId ?? pendingSend?.sessionId;
  const observers = (
    <ConversationObservers
      conversationKey={conversationKey}
      executionSource={executionSource}
      feedbackHintBottomOffset={feedbackHintBottomOffset}
      sessionId={listKey}
      snapshot={live}
    />
  );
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
  const { t } = useI18n();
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
  const modelChoice = useSyncExternalStore(
    subscriptionModelSource?.subscribe ?? subscribeToNoModelChoice,
    subscriptionModelSource?.get ?? getNoModelChoice,
  );
  const currentModelChoice = modelChoice?.sessionId === sessionId ? modelChoice : undefined;
  const isEnterprise = isEnterpriseProfile();
  const subscriptionPromptMessageId = getSubscriptionPromptMessageId({
    executionSource,
    hasNewerMessages,
    isEnterprise,
    latestMessage: latestProjectedMessage,
    modelChoice: currentModelChoice,
  });
  const failureModelSwitchMessageId =
    executionSource === 'local' &&
    !isEnterprise &&
    !hasNewerMessages &&
    currentModelChoice &&
    !currentModelChoice.isUsingSubscriptionModel &&
    latestProjectedMessage?.role === 'assistant' &&
    latestProjectedMessage.status === 'error'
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
  const liveTail = hasNewerMessages ? undefined : latestProjectedMessage;
  const showDisclaimer =
    liveTail?.role === 'assistant' &&
    (liveTail.status === 'success' || liveTail.status === 'paused');
  // Appending a turn must not shrink a previously measured row. A copied
  // answer above a fork divider or inside an editing group still owns its note.
  const inlineDisclaimer = !!editing || listMessages.at(-1) !== liveTail;
  // Keep the footer slot through a user-only update until the list has placed
  // that row, even if the assistant has not arrived yet.
  const footerId = inlineDisclaimer ? undefined : liveTail?.id;
  const pendingAnswer = liveTail?.role === 'assistant' && liveTail.status === 'pending';
  const disclaimer = showDisclaimer ? t('chat.input.disclaimer') : undefined;
  const assistantFooter = useMemo(
    () =>
      footerId ? (
        <MessageFooter
          id={footerId}
          phase={pendingAnswer ? 'pending' : showDisclaimer ? 'settled' : 'hidden'}
          disclaimer={disclaimer}
          disclaimerTestID="assistant-message-disclaimer"
        />
      ) : undefined,
    [disclaimer, footerId, pendingAnswer, showDisclaimer],
  );
  const latestAssistant = hasNewerMessages
    ? undefined
    : listMessages.findLast((item) => item.role === 'assistant');
  const latestAssistantParts =
    latestAssistant && 'parts' in latestAssistant.data ? latestAssistant.data.parts : undefined;
  const latestAssistantWaiting =
    !hasNewerMessages &&
    isAssistantMessageWaiting(
      latestAssistant
        ? {
            id: latestAssistant.id,
            status: latestAssistant.status,
            parts: latestAssistantParts,
          }
        : undefined,
      live,
    );
  const { cherryState: latestAssistantCherryState } = useCherryIpMessageState(
    latestAssistant?.id ?? 'idle',
    latestAssistant?.status ?? 'success',
    latestAssistantParts,
    latestAssistantWaiting,
  );
  const conversationCherryState: CherryIpState =
    pendingSend && !hasNewerMessages && latestAssistant?.status !== 'pending'
      ? 'thinking'
      : latestAssistantCherryState;
  usePublishChatMirrorActivity(conversationCherryState);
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
  const [isLongPressEnabled] = usePreference('ui.chat.long_press_actions');
  const actionMode = !isAssistantToolbarEnabled ? 'none' : isLongPressEnabled ? 'menu' : 'toolbar';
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
          actionMode={actionMode}
          message={message}
          renderUsage={renderUsage}
        />
      );
    },
    [assistantPresentation, actionMode, renderUsage],
  );
  const messageListExtraData = useMemo(
    () => ({
      assistantPresentation,
      actionMode,
      renderUsage,
    }),
    [assistantPresentation, actionMode, renderUsage],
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
      <>
        {observers}
        <ChatDraftState contentBottomInset={contentBottomInset} modelSetup={draftModelSetup} />
      </>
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
      <>
        {observers}
        <Composer.Clearance>
          <StateRegion placement="fill">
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
          </StateRegion>
        </Composer.Clearance>
      </>
    );
  }

  const transcript = (
    // No background of its own: the screen paints it, and a layer reaching over the composer leaves
    // the composer visible beneath it.
    <ContentStack size="fill" onTouchStart={onQuoteTakeover}>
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
            disclaimerMessageId={inlineDisclaimer && showDisclaimer ? liveTail.id : undefined}
            subscriptionPrompt={
              subscriptionPromptMessageId && currentModelChoice
                ? {
                    messageId: subscriptionPromptMessageId,
                    planName: currentModelChoice.planName,
                    open: currentModelChoice.open,
                  }
                : undefined
            }
            failureModelSwitch={
              failureModelSwitchMessageId && currentModelChoice
                ? {
                    messageId: failureModelSwitchMessageId,
                    open: currentModelChoice.open,
                  }
                : undefined
            }
            editingMessageId={editing?.messageId}
            messages={mergedMessages}
            timestampMessageIds={timestampMessageIds}
          >
            <ChatSessionProvider value={sessionId}>
              <MessageFailureReportProvider onReport={reportMessage}>
                <ChatMessageBlocks
                  messages={listMessages}
                  sessionId={executionSource === 'local' ? listKey : undefined}
                >
                  <ExpandedAnswerProvider messages={listMessages} renderUsage={renderUsage}>
                    <ChatTranscript
                      isMessageMenuEnabled={actionMode === 'menu'}
                      assistantFooter={assistantFooter}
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
                </ChatMessageBlocks>
              </MessageFailureReportProvider>
            </ChatSessionProvider>
          </ChatMessageRowProvider>
        </AssistantMessageActionsProvider>
      </MessageTranslationProvider>
    </ContentStack>
  );
  return (
    <>
      {observers}
      {transcript}
    </>
  );
}

export type { ChatTurnNavigator } from './chatTurns';
export { ChatDraftState } from './components/ChatDraftState';
export { ChatEmptyState } from './components/ChatEmptyState';
export {
  AssistantMessageUsage,
  RemoteAssistantMessageUsage,
} from './components/AssistantMessageUsage';
