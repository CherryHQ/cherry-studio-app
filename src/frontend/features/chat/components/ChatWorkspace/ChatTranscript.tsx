import {
  Transcript,
  type NshTranscriptHandle,
  useComposerExpansion,
  useProgressiveBlurRescan,
} from '@cherrystudio/ui/components';
import { useTranscriptInsets, useHeaderInset } from '@cherrystudio/ui/layout';
import { TranscriptEdges } from '@cherrystudio/ui/materials';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { type ComponentProps, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useSpeechPlaybackInset } from '@/frontend/appShell/speechPlayback';
import { useOptionalComposerPresentationSignals } from '@/frontend/components/Composer';
import {
  MessageList,
  type MessageListHandle,
  type MessageListItem,
} from '@/frontend/components/Message';

import { ChatShareDragSelection } from '../../share/ChatShareDragSelection';
import { useChatShareFooterHeight, useIsChatShareSelecting } from '../../share/chatShareSelection';
import type { ChatTurnNavigator } from './chatTurns';
import { ChatArtifactsDrawer } from './components/ChatArtifactsDrawer';
import { ChatHistoryErrorBanner } from './components/ChatHistoryErrorBanner';
import type { AssistantMessagePresentation } from './components/ChatMessage';
import { ChatNshTranscript } from './components/ChatNshTranscript';
import { ChatTurnDirectory, MAX_TRIGGER_TICKS } from './components/ChatTurnDirectory';
import { useMessageListInitialRenderGate } from './hooks/useMessageListInitialRenderGate';
import { requiresStandardTranscript } from './utils/nshRows';

type ChatTranscriptProps = Omit<
  ComponentProps<typeof MessageList>,
  'bottomAccessoryHeight' | 'contentTopInset' | 'visualBottomAccessoryHeight'
> & {
  artifactsMessages?: readonly MessageListItem[];
  artifactsSessionId?: string;
  contentTopInset?: number;
  hasOlderMessages?: boolean;
  hiddenUserTurnCount?: number;
  historyErrorTitle?: string;
  isLoadingMore: boolean;
  isRetryingHistory?: boolean;
  nsh?: { assistant: AssistantMessagePresentation; disclaimerMessageId?: string };
  onRetryHistory?: () => void;
  requiresInitialLayout: boolean;
  surface?: 'default' | 'sheet';
  turnNavigator?: ChatTurnNavigator;
};

export function ChatTranscript({
  artifactsMessages,
  artifactsSessionId,
  hasOlderMessages = false,
  hiddenUserTurnCount = 0,
  historyErrorTitle,
  requiresInitialLayout,
  isLoadingMore,
  isRetryingHistory = false,
  nsh,
  onReady,
  onRetryHistory,
  surface = 'default',
  turnNavigator,
  contentTopInset: topInsetOverride,
  ...list
}: ChatTranscriptProps) {
  const { t } = useTranslation();
  const composer = useComposerExpansion();
  const rescanBackdrop = useProgressiveBlurRescan(list.dataKey);
  const composerPresentation = useOptionalComposerPresentationSignals();
  const listRef = useRef<MessageListHandle>(null);
  const nshRef = useRef<NshTranscriptHandle>(null);
  const scrollToMessage = useCallback(
    (messageId: string) =>
      (nshRef.current ?? listRef.current)?.scrollToMessage(messageId) ?? Promise.resolve(false),
    [],
  );
  const isSelecting = useIsChatShareSelecting();
  const { height: selectionFooterHeight } = useChatShareFooterHeight();
  const liveDockHeight = composer?.meta.compactDockHeight;
  const dockLift = composer?.meta.dockLift;
  const reportedHeaderHeight = useHeaderInset(useHeaderHeight(), 'overlay');
  const speechInset = useSpeechPlaybackInset();
  const { scrollProgress, bottomAccessoryHeight, visualBottomAccessoryHeight, contentTopInset } =
    useTranscriptInsets({
      reportedHeaderHeight,
      topInsetOverride,
      speechInset,
      selectionFooterHeight: isSelecting ? selectionFooterHeight : undefined,
      composerInset: composer?.meta.contentInset,
      liveDockHeight,
      dockLift,
    });
  const readerKey =
    nsh &&
    surface === 'default' &&
    !isSelecting &&
    !list.hasNewerMessages &&
    list.initialLayoutReady &&
    typeof list.initialScrollTarget !== 'object' &&
    list.messages.length &&
    !list.messages.some(requiresStandardTranscript)
      ? list.dataKey
      : undefined;
  // A failed reader is retired for the current window only. The saved preference stays intact.
  const [failedWindow, setFailedWindow] = useState<string>();
  if (failedWindow && failedWindow !== readerKey) setFailedWindow(undefined);
  const usingNsh = Boolean(readerKey && !failedWindow);
  const { isCoverVisible, markListLoaded } = useMessageListInitialRenderGate({
    renderGateKey: usingNsh ? `nsh:${list.dataKey}` : list.dataKey,
    requiresInitialHistoryLayout: usingNsh || requiresInitialLayout,
  });
  const handleReady = () => {
    markListLoaded();
    rescanBackdrop();
    onReady?.();
  };
  let userTurnCount = hiddenUserTurnCount;
  for (const message of list.messages) {
    if (message.role === 'user') userTurnCount += 1;
  }
  const showTranscriptOverlays = !isSelecting && !isCoverVisible && !composer?.state.isPresented;
  const showTurnDirectory = Boolean(
    showTranscriptOverlays &&
    turnNavigator &&
    (userTurnCount >= 2 || hasOlderMessages || list.hasNewerMessages),
  );
  return (
    <Transcript
      isLoadingMore={isLoadingMore}
      isCoverVisible={isCoverVisible}
      loadingLabel={t('chat.history.loading')}
      surface={surface}
      contentTopInset={contentTopInset}
      error={
        showTranscriptOverlays && historyErrorTitle ? (
          <ChatHistoryErrorBanner
            isRetrying={isRetryingHistory}
            onRetry={onRetryHistory}
            title={historyErrorTitle}
          />
        ) : null
      }
    >
      {usingNsh && readerKey && nsh ? (
        <ChatNshTranscript
          key={readerKey}
          dataKey={readerKey}
          {...nsh}
          ref={nshRef}
          scrollProgress={scrollProgress}
          renderMessage={list.renderMessage}
          contentTopInset={contentTopInset}
          contentBottomInset={list.contentBottomInset}
          dockHeight={visualBottomAccessoryHeight}
          messages={list.messages}
          startAtEnd={list.initialScrollTarget === 'end'}
          enteringMessageId={list.enteringMessageId}
          onLoadOlder={
            isLoadingMore || historyErrorTitle ? undefined : () => void list.onLoadOlder?.()
          }
          onFallback={() => setFailedWindow(readerKey)}
          onReady={handleReady}
        />
      ) : (
        <ChatShareDragSelection
          listRef={listRef}
          topInset={contentTopInset}
          bottomInset={isSelecting ? selectionFooterHeight : 0}
        >
          <MessageList
            {...list}
            ref={listRef}
            bottomAccessoryHeight={bottomAccessoryHeight}
            contentTopInset={contentTopInset}
            isKeyboardDismissPending={composerPresentation?.keyboardDismissPending}
            visualBottomAccessoryHeight={
              composer && !isSelecting ? visualBottomAccessoryHeight : undefined
            }
            selection={isSelecting}
            scrollProgress={scrollProgress}
            onReady={handleReady}
          />
        </ChatShareDragSelection>
      )}
      {surface === 'default' && !composer?.state.isPresented ? (
        <TranscriptEdges
          bottomTestID="chat-transcript-bottom-scrim"
          bottomAccessoryHeight={composer && !isSelecting ? visualBottomAccessoryHeight : undefined}
        />
      ) : null}
      {artifactsSessionId && showTranscriptOverlays ? (
        <ChatArtifactsDrawer
          key={artifactsSessionId}
          bottomAccessoryHeight={liveDockHeight ?? bottomAccessoryHeight}
          contentBottomInset={list.contentBottomInset}
          contentTopInset={contentTopInset}
          dockLift={dockLift}
          hasTurnDirectory={showTurnDirectory}
          keyboardOffset={list.keyboardOffset ?? 0}
          messages={artifactsMessages ?? list.messages}
          sessionId={artifactsSessionId}
        />
      ) : null}
      {showTurnDirectory && turnNavigator ? (
        <ChatTurnDirectory
          key={turnNavigator.scope}
          bottomAccessoryHeight={liveDockHeight ?? bottomAccessoryHeight}
          contentBottomInset={list.contentBottomInset}
          contentTopInset={contentTopInset}
          dockLift={dockLift}
          keyboardOffset={list.keyboardOffset ?? 0}
          navigator={turnNavigator}
          scrollProgress={scrollProgress}
          scrollToMessage={scrollToMessage}
          turnCount={hasOlderMessages || list.hasNewerMessages ? MAX_TRIGGER_TICKS : userTurnCount}
        />
      ) : null}
    </Transcript>
  );
}
