import {
  Transcript,
  useNshTranscriptSession,
  type NshTranscriptHandle,
  useComposerExpansion,
  useProgressiveBlurRescan,
} from '@cherrystudio/ui/components';
import { useTranscriptInsets, useHeaderInset } from '@cherrystudio/ui/layout';
import { TranscriptEdges } from '@cherrystudio/ui/materials';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { type ComponentProps, useCallback, useRef, useState } from 'react';

import { useSpeechPlaybackInset } from '@/frontend/appShell/speechPlayback';
import { useOptionalComposerPresentationSignals } from '@/frontend/components/Composer';
import {
  MessageList,
  type MessageListHandle,
  type MessageListItem,
} from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';

import { ChatShareDragSelection } from '../../../../share/ChatShareDragSelection';
import {
  useChatShareFooterHeight,
  useIsChatShareSelecting,
} from '../../../../share/chatShareSelection';
import type { ChatTurnNavigator } from '../../chatTurns';
import { useMessageListInitialRenderGate } from '../../hooks/useMessageListInitialRenderGate';
import { ChatArtifactsDrawer } from '../ChatArtifactsDrawer';
import { ChatHistoryErrorBanner } from '../ChatHistoryErrorBanner';
import { ChatNshTranscript } from '../ChatNshTranscript';
import { ChatTurnDirectory, MAX_TRIGGER_TICKS } from '../ChatTurnDirectory';

type ChatTranscriptProps = Omit<
  ComponentProps<typeof MessageList>,
  'bottomAccessoryHeight' | 'contentTopInset' | 'visualBottomAccessoryHeight'
> & {
  renderUsage?: ComponentProps<typeof ChatNshTranscript>['renderUsage'];
  assistantPresentation?: ComponentProps<typeof ChatNshTranscript>['assistantPresentation'];
  artifactsMessages?: readonly MessageListItem[];
  artifactsSessionId?: string;
  contentTopInset?: number;
  hasOlderMessages?: boolean;
  hiddenUserTurnCount?: number;
  historyErrorTitle?: string;
  isLoadingMore: boolean;
  isRetryingHistory?: boolean;
  onRetryHistory?: () => void;
  requiresInitialLayout: boolean;
  surface?: 'default' | 'sheet';
  turnNavigator?: ChatTurnNavigator;
};

export function ChatTranscript({
  assistantPresentation,
  renderUsage,
  artifactsMessages,
  artifactsSessionId,
  hasOlderMessages = false,
  hiddenUserTurnCount = 0,
  historyErrorTitle,
  requiresInitialLayout,
  renderMessage,
  extraData,
  isLoadingMore,
  isRetryingHistory = false,
  onReady,
  onRetryHistory,
  surface = 'default',
  turnNavigator,
  contentTopInset: topInsetOverride,
  ...list
}: ChatTranscriptProps) {
  const { t } = useI18n();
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
  const nsh = useNshTranscriptSession();
  const renderGateKey = nsh ? `nsh:${list.dataKey}` : list.dataKey;
  const [failedWindow, setFailedWindow] = useState<string>();
  if (failedWindow && failedWindow !== renderGateKey) setFailedWindow(undefined);
  const { isCoverVisible, markListLoaded } = useMessageListInitialRenderGate({
    renderGateKey,
    requiresInitialHistoryLayout: nsh ? list.initialLayoutReady === false : requiresInitialLayout,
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
  const showTranscriptOverlays =
    !failedWindow && !isSelecting && !isCoverVisible && !composer?.state.isPresented;
  const showTurnDirectory = Boolean(
    showTranscriptOverlays &&
    turnNavigator &&
    (userTurnCount >= 2 || hasOlderMessages || list.hasNewerMessages),
  );
  return (
    <Transcript
      isLoadingMore={isLoadingMore && !failedWindow}
      isCoverVisible={isCoverVisible}
      loadingLabel={t('chat.history.loading')}
      surface={surface}
      contentTopInset={contentTopInset}
      error={
        failedWindow ? (
          <ChatHistoryErrorBanner
            title={t('chat.nsh.failed')}
            onRetry={() => setFailedWindow(undefined)}
          />
        ) : showTranscriptOverlays && historyErrorTitle ? (
          <ChatHistoryErrorBanner
            isRetrying={isRetryingHistory}
            onRetry={onRetryHistory}
            title={historyErrorTitle}
          />
        ) : null
      }
    >
      {nsh ? (
        !failedWindow &&
        list.initialLayoutReady !== false && (
          <ChatNshTranscript
            key={renderGateKey}
            {...list}
            assistantPresentation={assistantPresentation}
            renderUsage={renderUsage}
            ref={nshRef}
            scrollProgress={scrollProgress}
            contentTopInset={contentTopInset}
            dockHeight={isSelecting ? bottomAccessoryHeight : visualBottomAccessoryHeight}
            onLoadOlder={isLoadingMore || historyErrorTitle ? undefined : list.onLoadOlder}
            onLoadNewer={isLoadingMore || historyErrorTitle ? undefined : list.onLoadNewer}
            onFailure={() => {
              setFailedWindow(renderGateKey);
              nsh.reset();
              handleReady();
            }}
            onReady={handleReady}
          />
        )
      ) : (
        <ChatShareDragSelection
          listRef={listRef}
          topInset={contentTopInset}
          bottomInset={isSelecting ? selectionFooterHeight : 0}
        >
          <MessageList
            {...list}
            renderMessage={renderMessage}
            extraData={extraData}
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
