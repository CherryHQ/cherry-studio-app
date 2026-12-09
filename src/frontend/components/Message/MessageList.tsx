import {
  MarkdownStyleProvider,
  ScrollInteractionBoundary,
  ScrollToBottomButton,
} from '@cherrystudio/ui/components';
import { KeyboardAwareLegendList } from '@legendapp/list/keyboard';
import { type LegendListRef, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { type LayoutChangeEvent, Platform, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import {
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useIsTabBarMinimizeLocked } from '@/frontend/appShell/navigationShell/state';
import { MarkdownTextConfigProvider } from '@/frontend/components/MarkdownText';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';
import { deepEqual } from '@/shared/utils/deepEqual';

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
import {
  type MessageListLiveTailHandle,
  MessageListLiveTailProvider,
} from './list/MessageListLiveTailContext';
import { MessageListRow } from './list/MessageListRow';
import { useMessageListScrollController } from './list/useMessageListScrollController';
import type { MessageListItem, MessageListProps, MessageListVisibleRow } from './types';

const SCROLL_BUTTON_GAP_ABOVE_ACCESSORY = 12;
const FULL_WIDTH = { width: '100%' } as const;

function areMessageListItemsEqual(previous: MessageListItem, next: MessageListItem) {
  return (
    previous.id === next.id &&
    previous.revision === next.revision &&
    previous.status === next.status &&
    previous.branch?.key === next.branch?.key &&
    deepEqual(previous, next)
  );
}

const MessageListTabBarScrollBinding = memo(function MessageListTabBarScrollBinding({
  baseKey,
  hasScrollableLayout,
}: {
  baseKey: string;
  hasScrollableLayout: boolean;
}) {
  const isTabBarMinimizeLocked = useIsTabBarMinimizeLocked();
  const [rebindEpoch, setRebindEpoch] = useState(0);

  useEffect(() => {
    if (!hasScrollableLayout || isTabBarMinimizeLocked) return;
    // Wait one frame so LegendList's UIScrollView bounds and Tabs.Host's updated
    // tabBarMinimizeBehavior ('never' -> 'onScrollUp') commit before rebinding.
    const frameId = requestAnimationFrame(() => {
      setRebindEpoch((current) => current + 1);
    });
    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [baseKey, hasScrollableLayout, isTabBarMinimizeLocked]);

  if (!TabBarScrollBindingView) return null;
  return (
    <TabBarScrollBindingView bindingKey={`${baseKey}:${rebindEpoch}`} edgeEffect="soft" enabled />
  );
});

const MessageListScrollToBottom = memo(function MessageListScrollToBottom({
  bottomAccessoryHeight,
  contentHeight,
  dataKey,
  hasMessages,
  hasNewerMessages,
  isFollowing,
  isKeyboardTransitioning,
  keyboardLift,
  label,
  onPress,
  scrollButtonBottom,
  scrollOffset,
  viewportHeight,
}: {
  bottomAccessoryHeight?: SharedValue<number>;
  contentHeight: SharedValue<{ dataKey: string | undefined; height: number }>;
  dataKey: string | undefined;
  hasMessages: boolean;
  hasNewerMessages: boolean;
  isFollowing: boolean;
  isKeyboardTransitioning: SharedValue<boolean>;
  keyboardLift: SharedValue<number>;
  label: string;
  onPress: () => void;
  scrollButtonBottom: SharedValue<number>;
  scrollOffset: SharedValue<number>;
  viewportHeight: SharedValue<number>;
}) {
  const [bottomState, setBottomState] = useState({ dataKey, isAtBottom: true });
  const bottomDataKey = useSharedValue(dataKey);
  const syncScrollButtonVisibility = useCallback((key: string | undefined, isAtBottom: boolean) => {
    setBottomState((current) =>
      current.dataKey === key && current.isAtBottom === isAtBottom
        ? current
        : { dataKey: key, isAtBottom },
    );
  }, []);

  useAnimatedReaction(
    () => {
      if (isKeyboardTransitioning.get()) return null;
      const content = contentHeight.get();
      const viewport = viewportHeight.get();
      // Match the keyboard adapter's capped inset, including short conversations
      // that become scrollable only once the keyboard covers part of the list.
      const inset = Math.min(viewport, (bottomAccessoryHeight?.get() ?? 0) + keyboardLift.get());
      return (
        content.dataKey !== dataKey ||
        viewport <= 0 ||
        isScrollToBottomButtonHidden(scrollOffset.get(), content.height + inset, viewport)
      );
    },
    (current, previous) => {
      if (current === null) return;
      const didChangeWindow = bottomDataKey.get() !== dataKey;
      if (didChangeWindow) bottomDataKey.set(dataKey);
      if (didChangeWindow || current !== previous) {
        scheduleOnRN(syncScrollButtonVisibility, dataKey, current);
      }
    },
  );

  if (!hasMessages) return null;

  return (
    <ScrollToBottomButton
      accessibilityLabel={label}
      bottomAccessoryHeight={scrollButtonBottom}
      gap={SCROLL_BUTTON_GAP_ABOVE_ACCESSORY}
      isAtBottom={
        !hasNewerMessages &&
        (isFollowing || bottomState.dataKey !== dataKey || bottomState.isAtBottom)
      }
      // The press only enters following mode, which already hides the
      // button. Mirroring an optimistic at-end state here would stick at
      // `true` whenever the scroll does not actually land at the end.
      onPress={onPress}
    />
  );
});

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
  isKeyboardDismissPending,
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
    saveFinalScrollAnchor,
    scrollToMessage,
  } = useMessageListScrollController({
    contentTopInset,
    dataKey,
    enteringMessageId,
    initialLayoutReady,
    initialScrollTarget,
    hasNewerMessages,
    isKeyboardDismissPending,
    listRef,
    messages,
    onReady,
    onTargetRestored,
    onReturnToLatest,
  });
  const attachList = useCallback(
    (list: LegendListRef | null) => {
      // A keyed window detaches before its replacement is attached. This is
      // the last chance to capture the outgoing list's current position.
      if (!list) saveFinalScrollAnchor();
      listRef.current = list;
    },
    [saveFinalScrollAnchor],
  );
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
  const getVisibleRowSnapshot = useCommittedCallback(() => {
    const state = listRef.current?.getState();
    if (!state) return null;

    const rows: MessageListVisibleRow[] = [];
    const data: readonly MessageListItem[] = state.data;
    const start = Math.max(0, state.startBuffered);
    const end = Math.min(data.length - 1, state.endBuffered);
    // LegendList positions start after the header and content padding.
    const leadingSpace = contentTopInset + MESSAGE_LIST_TOP_PADDING;
    for (let index = start; index <= end; index++) {
      const top = state.positionAtIndex(index) + leadingSpace;
      const size = state.sizeAtIndex(index);
      if (Number.isFinite(top) && Number.isFinite(size) && size > 0) {
        rows.push({ id: data[index].id, top, bottom: top + size });
      }
    }
    return { dataKey, scrollOffset: state.scroll, rows };
  });
  useImperativeHandle(
    ref,
    () => ({
      beginInteraction: handleScrollBeginDrag,
      endInteraction: handleScrollEndDrag,
      getScrollOffset: () => scrollOffset.get(),
      getVisibleRowSnapshot,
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
      getVisibleRowSnapshot,
      handleScrollBeginDrag,
      handleScrollEndDrag,
      scrollOffset,
      scrollToMessage,
      viewportHeight,
    ],
  );
  const liveTailRef = useRef<MessageListLiveTailHandle>(null);
  const syncLiveTailVisibility = useCallback((key: string | undefined, isInView: boolean) => {
    liveTailRef.current?.setInView(key, isInView);
  }, []);
  const isLiveTailInView = useSharedValue({ dataKey, isInView: true });
  const [hasListLayout, setHasListLayout] = useState(false);
  const handleListContentSizeChange = useCallback(
    (_width: number, height: number) => {
      const current = contentHeight.get();
      if (current.dataKey !== dataKey || current.height !== height) {
        contentHeight.set({ dataKey, height });
      }
      handleContentSizeChange();
    },
    [contentHeight, dataKey, handleContentSizeChange],
  );
  const handleListLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      viewportHeight.set(height);
      if (height > 0) setHasListLayout(true);
      handleLayout(event);
    },
    [handleLayout, viewportHeight],
  );

  useAnimatedReaction(
    () => {
      if (isKeyboardTransitioning.get()) return null;
      const content = contentHeight.get();
      const viewport = viewportHeight.get();
      if (content.dataKey !== dataKey || viewport <= 0) {
        return true;
      }
      const inset = Math.min(viewport, (bottomAccessoryHeight?.get() ?? 0) + keyboardLift.get());
      const previous = isLiveTailInView.get();
      return isMessageListLiveTailInView(
        scrollOffset.get(),
        content.height + inset,
        viewport,
        contentBottomInset,
        previous.dataKey !== dataKey || previous.isInView,
      );
    },
    (current) => {
      if (current === null) return;
      const previous = isLiveTailInView.get();
      if (previous.dataKey !== dataKey || previous.isInView !== current) {
        isLiveTailInView.set({ dataKey, isInView: current });
        scheduleOnRN(syncLiveTailVisibility, dataKey, current);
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
  const liveTailVisibilityOverride = isFollowing ? true : undefined;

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
      <MessageListLiveTailProvider
        dataKey={dataKey}
        isVisible={liveTailVisibilityOverride}
        ref={liveTailRef}
      >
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
                <MarkdownTextConfigProvider>
                  <KeyboardAwareLegendList
                    // Give each window its own list: LegendList calls set$('readyToRender') during render on dataKey changes,
                    // triggering React's "Cannot update a component while rendering a different component" warning.
                    key={dataKey ?? 'live'}
                    ref={attachList}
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
                    itemsAreEqual={areMessageListItemsEqual}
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
                </MarkdownTextConfigProvider>
              </MarkdownStyleProvider>
            )}
          </ScrollInteractionBoundary>
          <MessageListScrollToBottom
            bottomAccessoryHeight={bottomAccessoryHeight}
            contentHeight={contentHeight}
            dataKey={dataKey}
            hasMessages={messages.length > 0}
            hasNewerMessages={hasNewerMessages}
            isFollowing={isFollowing}
            isKeyboardTransitioning={isKeyboardTransitioning}
            keyboardLift={keyboardLift}
            label={t('chat.message.scrollToBottom')}
            onPress={handleScrollToEnd}
            scrollButtonBottom={scrollButtonBottom}
            scrollOffset={scrollOffset}
            viewportHeight={viewportHeight}
          />
          {Platform.OS === 'ios' && isLiquidGlassAvailable && TabBarScrollBindingView ? (
            <MessageListTabBarScrollBinding
              baseKey={dataKey ?? messages[0]?.id ?? 'live'}
              hasScrollableLayout={hasListLayout && messages.length > 0}
            />
          ) : null}
        </View>
      </MessageListLiveTailProvider>
    </MessageListDisclosureProvider>
  );
}
