import {
  MarkdownStyleProvider,
  ScrollInteractionBoundary,
  ScrollToBottomButton,
} from '@cherrystudio/ui/components';
import { KeyboardAwareLegendList } from '@legendapp/list/keyboard';
import { type LegendListRef, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type LayoutChangeEvent, Platform, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import {
  runOnJS,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';

import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

import { TabBarScrollBindingView } from '../../../../modules/tab-bar-menu';
import { MessageListDisclosureProvider } from './list/MessageListDisclosureContext';
import {
  getMessageListScrollProgress,
  getMessageRowType,
  isMessageListLiveTailInView,
  isScrollToBottomButtonHidden,
  MAINTAIN_VISIBLE_CONTENT_POSITION,
  MESSAGE_LIST_TOP_PADDING,
  messageKeyExtractor,
} from './list/messageListLayout';
import { MessageListLiveTailProvider } from './list/MessageListLiveTailContext';
import { MessageListRow } from './list/MessageListRow';
import { useMessageListScrollController } from './list/useMessageListScrollController';
import type { MessageListItem, MessageListProps } from './types';

const SCROLL_BUTTON_GAP_ABOVE_ACCESSORY = 12;
const FULL_WIDTH = { width: '100%' } as const;

export function MessageList({
  bottomAccessoryHeight,
  visualBottomAccessoryHeight,
  contentBottomInset,
  contentTopInset,
  dataKey,
  enteringMessageId,
  extraData,
  initialLayoutReady = true,
  initialScrollTarget,
  hasNewerMessages = false,
  keyboardOffset,
  keyboardShouldPersistTaps = 'handled',
  messages,
  onLoadOlder,
  onLoadNewer,
  onReturnToLatest,
  onReady,
  onTargetRestored,
  renderMessage,
  ref,
  rowInsets,
  scrollProgress,
}: MessageListProps) {
  const { t } = useTranslation();
  const listRef = useRef<LegendListRef | null>(null);
  const {
    handleContentSizeChange,
    handleDisclosureToggle,
    handleLayout,
    handleLoad,
    handleMomentumScrollBegin,
    handleMomentumScrollEnd,
    handleScroll,
    handleScrollBeginDrag,
    handleScrollEndDrag,
    handleScrollToEnd,
    handleTouchStart,
    isFollowing,
    isKeyboardTransitioning,
    scrollToMessage,
  } = useMessageListScrollController({
    contentTopInset,
    dataKey,
    enteringMessageId,
    initialLayoutReady,
    initialScrollTarget,
    hasNewerMessages,
    listRef,
    messages,
    onReady,
    onTargetRestored,
    onReturnToLatest,
  });
  const { height: keyboardHeight, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const freezeKeyboardLayout = useSharedValue(true);
  const keyboardLift = useDerivedValue(() =>
    keyboardOffset === undefined
      ? 0
      : Math.max(0, -keyboardHeight.get() - keyboardProgress.get() * keyboardOffset),
  );
  const scrollButtonBottom = useDerivedValue(
    () =>
      visualBottomAccessoryHeight?.get() ??
      (bottomAccessoryHeight?.get() ?? 0) + keyboardLift.get(),
  );
  const contentHeight = useSharedValue({ dataKey, height: 0 });
  const viewportHeight = useSharedValue(0);
  const scrollOffset = useSharedValue(0);
  useImperativeHandle(
    ref,
    () => ({
      beginInteraction: handleScrollBeginDrag,
      endInteraction: handleScrollEndDrag,
      scrollToMessage,
      scrollBy(distance) {
        const maximum = Math.max(
          0,
          contentHeight.get().height + (bottomAccessoryHeight?.get() ?? 0) - viewportHeight.get(),
        );
        listRef.current?.scrollToOffset({
          offset: Math.max(0, Math.min(maximum, scrollOffset.get() + distance)),
          animated: false,
        });
      },
    }),
    [
      bottomAccessoryHeight,
      contentHeight,
      handleScrollBeginDrag,
      handleScrollEndDrag,
      scrollOffset,
      scrollToMessage,
      viewportHeight,
    ],
  );
  const [bottomState, setBottomState] = useState({ dataKey, isAtBottom: true });
  const syncScrollButtonVisibility = useCallback((key: string | undefined, isAtBottom: boolean) => {
    setBottomState({ dataKey: key, isAtBottom });
  }, []);
  const [liveTailState, setLiveTailState] = useState({ dataKey, isInView: true });
  const syncLiveTailVisibility = useCallback((key: string | undefined, isInView: boolean) => {
    setLiveTailState({ dataKey: key, isInView });
  }, []);
  const isLiveTailInView = useSharedValue(true);
  const handleListContentSizeChange = useCallback(
    (_width: number, height: number) => {
      contentHeight.set({ dataKey, height });
      handleContentSizeChange();
    },
    [contentHeight, dataKey, handleContentSizeChange],
  );
  const handleListLayout = useCallback(
    (event: LayoutChangeEvent) => {
      viewportHeight.set(event.nativeEvent.layout.height);
      handleLayout(event);
    },
    [handleLayout, viewportHeight],
  );

  useAnimatedReaction(
    () => {
      if (isKeyboardTransitioning.get()) return null;
      const content = contentHeight.get();
      const viewport = viewportHeight.get();
      // Match the keyboard adapter's capped inset, including short conversations
      // that become scrollable only once the keyboard covers part of the list.
      const inset = Math.min(viewport, (bottomAccessoryHeight?.get() ?? 0) + keyboardLift.get());
      return {
        dataKey,
        isAtBottom:
          content.dataKey !== dataKey ||
          viewport <= 0 ||
          isScrollToBottomButtonHidden(scrollOffset.get(), content.height + inset, viewport),
      };
    },
    (current, previous) => {
      if (!current) return;
      if (
        previous === null ||
        current.dataKey !== previous.dataKey ||
        current.isAtBottom !== previous.isAtBottom
      ) {
        runOnJS(syncScrollButtonVisibility)(current.dataKey, current.isAtBottom);
      }
    },
  );

  useAnimatedReaction(
    () => {
      if (isKeyboardTransitioning.get()) return null;
      const content = contentHeight.get();
      const viewport = viewportHeight.get();
      if (content.dataKey !== dataKey || viewport <= 0) {
        return { dataKey, isInView: true };
      }
      const inset = Math.min(viewport, (bottomAccessoryHeight?.get() ?? 0) + keyboardLift.get());
      return {
        dataKey,
        isInView: isMessageListLiveTailInView(
          scrollOffset.get(),
          content.height + inset,
          viewport,
          contentBottomInset,
          isLiveTailInView.get(),
        ),
      };
    },
    (current, previous) => {
      if (!current) return;
      isLiveTailInView.set(current.isInView);
      if (
        previous === null ||
        current.dataKey !== previous.dataKey ||
        current.isInView !== previous.isInView
      ) {
        runOnJS(syncLiveTailVisibility)(current.dataKey, current.isInView);
      }
    },
  );

  useAnimatedReaction(
    () => {
      if (!scrollProgress) {
        return -1;
      }
      const content = contentHeight.get();
      const viewport = viewportHeight.get();
      if (content.dataKey !== dataKey || viewport <= 0) {
        return -1;
      }
      const inset = Math.min(viewport, (bottomAccessoryHeight?.get() ?? 0) + keyboardLift.get());
      return getMessageListScrollProgress(
        scrollOffset.get(),
        content.height + inset,
        viewport,
        hasNewerMessages,
      );
    },
    (nextProgress, previousProgress) => {
      if (scrollProgress && nextProgress >= 0 && nextProgress !== previousProgress) {
        scrollProgress.set(nextProgress);
      }
    },
  );
  // Following keeps the end on screen by definition, including the frame
  // between content growth and the stick-to-bottom correction.
  const isLiveTailVisible =
    isFollowing || liveTailState.dataKey !== dataKey || liveTailState.isInView;

  const listHeader = useMemo(() => <View style={{ height: contentTopInset }} />, [contentTopInset]);
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: contentBottomInset,
      paddingTop: MESSAGE_LIST_TOP_PADDING,
    }),
    [contentBottomInset],
  );
  const renderMessageRow = useCallback(
    ({ extraData: rowExtraData, item }: LegendListRenderItemProps<MessageListItem>) => (
      <MessageListRow
        extraData={rowExtraData}
        message={item}
        renderMessage={renderMessage}
        insets={rowInsets}
      />
    ),
    [renderMessage, rowInsets],
  );
  const listExtraData = useMemo(
    () => (rowInsets ? { content: extraData, rowInsets } : extraData),
    [extraData, rowInsets],
  );
  const handleStartReached = useCallback(() => {
    if (!onLoadOlder) {
      return;
    }

    void onLoadOlder();
  }, [onLoadOlder]);
  const sharedValues = useMemo(() => ({ scrollOffset }), [scrollOffset]);
  const handleEndReached = useCallback(() => {
    void onLoadNewer?.();
  }, [onLoadNewer]);

  return (
    <MessageListDisclosureProvider onDisclosureToggle={handleDisclosureToggle}>
      <MessageListLiveTailProvider isVisible={isLiveTailVisible}>
        <View className="flex-1" testID="chat-message-list">
          <ScrollInteractionBoundary
            onMomentumScrollBegin={handleMomentumScrollBegin}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScrollEndDrag={handleScrollEndDrag}
            onTouchStart={handleTouchStart}
          >
            {(scrollHandlers) => (
              <MarkdownStyleProvider>
                <KeyboardAwareLegendList
                  // Give each window its own list: LegendList calls set$('readyToRender') during render on dataKey changes,
                  // triggering React's "Cannot update a component while rendering a different component" warning.
                  key={dataKey ?? 'live'}
                  ref={listRef}
                  {...scrollHandlers}
                  applyWorkaroundForContentInsetHitTestBug
                  contentContainerStyle={contentContainerStyle}
                  contentInsetAdjustmentBehavior="never"
                  contentInsetEndAdjustment={bottomAccessoryHeight}
                  data={messages}
                  {...(dataKey ? { dataKey } : {})}
                  drawDistance={80}
                  estimatedItemSize={300}
                  estimatedHeaderSize={contentTopInset}
                  extraData={listExtraData}
                  freeze={keyboardOffset === undefined ? freezeKeyboardLayout : undefined}
                  getItemType={getMessageRowType}
                  keyExtractor={messageKeyExtractor}
                  keyboardDismissMode="none"
                  keyboardLiftBehavior={isFollowing ? 'persistent' : 'never'}
                  keyboardOffset={keyboardOffset}
                  keyboardShouldPersistTaps={keyboardShouldPersistTaps}
                  ListHeaderComponent={listHeader}
                  {...(!dataKey ? { initialScrollAtEnd: true } : {})}
                  maintainVisibleContentPosition={MAINTAIN_VISIBLE_CONTENT_POSITION}
                  onContentSizeChange={handleListContentSizeChange}
                  onLayout={handleListLayout}
                  onLoad={handleLoad}
                  onScroll={handleScroll}
                  onStartReached={onLoadOlder ? handleStartReached : undefined}
                  onStartReachedThreshold={0.05}
                  onEndReached={hasNewerMessages ? handleEndReached : undefined}
                  onEndReachedThreshold={0.3}
                  // Message parts own local disclosure state. Keep recycling disabled
                  // until that state is explicitly reset with LegendList recycling hooks.
                  recycleItems={false}
                  renderItem={renderMessageRow}
                  scrollEventThrottle={16}
                  scrollsToTop
                  sharedValues={sharedValues}
                  showsVerticalScrollIndicator={false}
                  className="flex-1"
                  // LegendList pins a list measured under 10 points wide to its widest row. A display
                  // switch can briefly squeeze the chat that far, and the pinned width then keeps it
                  // there; an explicit width follows the container again.
                  style={FULL_WIDTH}
                />
              </MarkdownStyleProvider>
            )}
          </ScrollInteractionBoundary>
          {messages.length > 0 ? (
            <ScrollToBottomButton
              accessibilityLabel={t('chat.message.scrollToBottom')}
              bottomAccessoryHeight={scrollButtonBottom}
              gap={SCROLL_BUTTON_GAP_ABOVE_ACCESSORY}
              isAtBottom={
                !hasNewerMessages &&
                (isFollowing || bottomState.dataKey !== dataKey || bottomState.isAtBottom)
              }
              // The press only enters following mode, which already hides the
              // button. Mirroring an optimistic at-end state here would stick at
              // `true` whenever the scroll does not actually land at the end.
              onPress={handleScrollToEnd}
            />
          ) : null}
          {Platform.OS === 'ios' && isLiquidGlassAvailable && TabBarScrollBindingView ? (
            <TabBarScrollBindingView bindingKey={dataKey ?? 'live'} edgeEffect="soft" enabled />
          ) : null}
        </View>
      </MessageListLiveTailProvider>
    </MessageListDisclosureProvider>
  );
}
