import { useComposerExpansion } from '@cherrystudio/ui/components';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { type ComponentProps, useCallback, useRef, useState } from 'react';
import { View } from 'react-native';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { mainHeaderRowHeight } from '@/frontend/appShell/header';
import { resolveHeaderContentInset } from '@/frontend/appShell/navigation';
import { useSpeechPlaybackInset } from '@/frontend/appShell/speechPlayback';
import { useOptionalComposerPresentationSignals } from '@/frontend/components/Composer';
import {
  MessageList,
  type MessageListHandle,
  type MessageListItem,
} from '@/frontend/components/Message';

import { ChatShareDragSelection } from '../../share/ChatShareDragSelection';
import { useChatShareFooterHeight, useIsChatShareSelecting } from '../../share/chatShareSelection';
import { RealtimeVoiceLiveMessages } from '../../voice/RealtimeVoiceLiveMessages';
import type { ChatTurnNavigator } from './chatTurns';
import { ChatArtifactsDrawer } from './components/ChatArtifactsDrawer';
import { ChatHistoryErrorBanner } from './components/ChatHistoryErrorBanner';
import { ChatInitialRenderCover } from './components/ChatInitialRenderCover';
import { ChatOlderMessagesIndicator } from './components/ChatOlderMessagesIndicator';
import { ChatTranscriptEdgeScrims } from './components/ChatTranscriptEdgeScrims';
import { ChatTurnDirectory, MAX_TRIGGER_TICKS } from './components/ChatTurnDirectory';
import { useMessageListInitialRenderGate } from './hooks/useMessageListInitialRenderGate';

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
  onRetryHistory?: () => void;
  requiresInitialLayout: boolean;
  realtimeSessionId?: string;
  surface?: 'default' | 'sheet';
  turnNavigator?: ChatTurnNavigator;
};

const SELECTION_ROW_INSETS = { horizontal: 8, user: 0, assistant: 0 };

export function ChatTranscript({
  artifactsMessages,
  artifactsSessionId,
  hasOlderMessages = false,
  hiddenUserTurnCount = 0,
  historyErrorTitle,
  requiresInitialLayout,
  realtimeSessionId,
  isLoadingMore,
  isRetryingHistory = false,
  onReady,
  onRetryHistory,
  surface = 'default',
  turnNavigator,
  contentTopInset: topInsetOverride,
  ...list
}: ChatTranscriptProps) {
  const composer = useComposerExpansion();
  const composerPresentation = useOptionalComposerPresentationSignals();
  const listRef = useRef<MessageListHandle>(null);
  const scrollToMessage = useCallback(
    (messageId: string) => listRef.current?.scrollToMessage(messageId) ?? Promise.resolve(false),
    [],
  );
  const isSelecting = useIsChatShareSelecting();
  const { height: selectionFooterHeight } = useChatShareFooterHeight();
  const bottomAccessoryHeight = useDerivedValue(() =>
    isSelecting ? selectionFooterHeight : (composer?.meta.contentInset.get() ?? 0),
  );
  const liveDockHeight = composer?.meta.compactDockHeight;
  const dockLift = composer?.meta.dockLift;
  const visualBottomAccessoryHeight = useDerivedValue(() =>
    Math.max(0, (liveDockHeight?.get() ?? 0) + (dockLift?.get() ?? 0)),
  );
  const scrollProgress = useSharedValue(1);
  const reportedHeaderHeight = useHeaderHeight();
  // A header hidden under a full-screen layer reports no height; keeping the last one leaves the
  // transcript where it was, so closing the layer lands back on the same content.
  const [headerHeight, setHeaderHeight] = useState(reportedHeaderHeight);
  if (reportedHeaderHeight > 0 && reportedHeaderHeight !== headerHeight) {
    setHeaderHeight(reportedHeaderHeight);
  }
  const { top } = useSafeAreaInsets();
  const speechInset = useSpeechPlaybackInset();
  const contentTopInset =
    (topInsetOverride ?? resolveHeaderContentInset(headerHeight, top + mainHeaderRowHeight)) +
    speechInset;
  const { isCoverVisible, markListLoaded } = useMessageListInitialRenderGate({
    renderGateKey: list.dataKey,
    requiresInitialHistoryLayout: requiresInitialLayout,
  });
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
    <View
      className={
        surface === 'sheet' ? 'min-h-0 flex-1 bg-transparent' : 'min-h-0 flex-1 bg-chat-background'
      }
    >
      {isLoadingMore ? (
        <View
          className="absolute right-0 left-0 z-10"
          pointerEvents="none"
          style={{ top: contentTopInset }}
        >
          <ChatOlderMessagesIndicator isLoading={isLoadingMore} />
        </View>
      ) : null}
      {showTranscriptOverlays && historyErrorTitle && !isLoadingMore ? (
        <View
          className="absolute right-0 left-0 z-10 px-4 py-1.5"
          pointerEvents="box-none"
          style={{ top: contentTopInset }}
        >
          <ChatHistoryErrorBanner
            isRetrying={isRetryingHistory}
            onRetry={onRetryHistory}
            title={historyErrorTitle}
          />
        </View>
      ) : null}
      <ChatShareDragSelection
        listRef={listRef}
        topInset={contentTopInset}
        bottomInset={isSelecting ? selectionFooterHeight : 0}
      >
        <MessageList
          {...list}
          footer={
            realtimeSessionId && !list.hasNewerMessages && !isSelecting ? (
              <RealtimeVoiceLiveMessages sessionId={realtimeSessionId} messages={list.messages} />
            ) : undefined
          }
          ref={listRef}
          bottomAccessoryHeight={bottomAccessoryHeight}
          contentTopInset={contentTopInset}
          isKeyboardDismissPending={composerPresentation?.keyboardDismissPending}
          visualBottomAccessoryHeight={
            composer && !isSelecting ? visualBottomAccessoryHeight : undefined
          }
          rowInsets={isSelecting ? SELECTION_ROW_INSETS : undefined}
          scrollProgress={scrollProgress}
          onReady={() => {
            markListLoaded();
            onReady?.();
          }}
        />
      </ChatShareDragSelection>
      {surface === 'default' && !composer?.state.isPresented ? (
        <ChatTranscriptEdgeScrims
          bottomAccessoryHeight={composer && !isSelecting ? visualBottomAccessoryHeight : undefined}
          contentTopInset={contentTopInset}
          statusBarInset={top}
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
      <ChatInitialRenderCover isVisible={isCoverVisible} />
    </View>
  );
}
