import { KeyboardAwareLegendList } from '@legendapp/list/keyboard';
import { type LegendListRef, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import {
  Fragment,
  memo,
  type ReactElement,
  type RefObject,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type LayoutChangeEvent, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import {
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { ContentStack } from '../../layout/content-stack';
import { MessageListDisclosureProvider } from '../../layout/message-list-disclosure';
import {
  MessageListLiveTailProvider,
  type MessageListLiveTailHandle,
} from '../../layout/message-list-live-tail';
import { useCommittedCallback } from '../../utils/use-committed-callback';
import { ScrollInteractionBoundary } from '../scroll-interaction';
import { ScrollToBottomButton } from '../scroll-to-bottom-button';
import {
  getMessageListScrollProgress,
  getScrollButtonDistance,
  isMessageListLiveTailInView,
  isScrollToBottomButtonHidden,
  MESSAGE_LIST_TOP_PADDING,
  MESSAGE_ROW_HORIZONTAL_PADDING,
  MESSAGE_ROW_VERTICAL_PADDING,
} from './list-metrics';
import { Row } from './row';
import { SearchTarget } from './search-target';
import type { TranscriptItem, TranscriptListProps, TranscriptVisibleRow } from './types';
import { useTranscriptScroll } from './use-transcript-scroll';

const SELECTION_ROW_INSETS = { horizontal: 8, user: 0, assistant: 0 } as const;
const SCROLL_BUTTON_GAP_ABOVE_ACCESSORY = 12;
const FULL_WIDTH = { width: '100%' } as const;

function TranscriptFooter({
  children,
  listRef,
  tailKey,
}: {
  children: ReactElement;
  listRef: RefObject<LegendListRef | null>;
  tailKey: string;
}) {
  const [placed, setPlaced] = useState({ tailKey, children });
  const waiting = placed.tailKey !== tailKey;
  if (!waiting && placed.children !== children) setPlaced({ tailKey, children });

  // Appends update the list's measured extent in its layout phase. Removing
  // the previous note earlier lets Android clamp the scroll to a shorter page.
  useLayoutEffect(() => {
    if (!waiting) return;
    return listRef.current?.getState().listen('lastItemKeys', ([key]) => {
      if (key === tailKey) setPlaced({ tailKey, children });
    });
  }, [children, listRef, tailKey, waiting]);
  return placed.children;
}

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
  const lastReported = useSharedValue(bottomState);

  useAnimatedReaction(
    () => {
      if (isKeyboardTransitioning.get()) return null;
      const content = contentHeight.get();
      const viewport = viewportHeight.get();
      // Match the keyboard adapter's capped inset, including short conversations
      // that become scrollable only once the keyboard covers part of the list.
      const inset = Math.min(viewport, (bottomAccessoryHeight?.get() ?? 0) + keyboardLift.get());
      if (content.dataKey !== dataKey || viewport <= 0) return 0;
      return getScrollButtonDistance(scrollOffset.get(), content.height + inset, viewport);
    },
    (distance) => {
      if (distance === null) return;
      const previous = lastReported.get();
      const sameWindow = previous.dataKey === dataKey;
      const isAtBottom = isScrollToBottomButtonHidden(distance, !sameWindow || previous.isAtBottom);
      if (sameWindow && isAtBottom === previous.isAtBottom) return;
      const next = { dataKey, isAtBottom };
      lastReported.set(next);
      scheduleOnRN(setBottomState, next);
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

export function TranscriptList<T extends TranscriptItem>({
  testID,
  memory,
  getItemType,
  keyExtractor,
  itemsAreEqual,
  shouldRestorePosition,
  contentProvider: ContentProvider = Fragment,
  scrollToBottomLabel,
  selection,
  assistantFooter,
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
  renderRow,
  ref,
  rowInsets = selection ? SELECTION_ROW_INSETS : undefined,
  scrollProgress,
}: TranscriptListProps<T>) {
  const maintainVisibleContentPosition = useMemo(
    () => ({ data: true, shouldRestorePosition }),
    [shouldRestorePosition],
  );
  const listRef = useRef<LegendListRef | null>(null);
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
  // Coalesce native size events on the producer side, before the UI thread
  // consumes them. Reading back the shared value can see the previous batch.
  const lastContentSize = useRef({ dataKey, height: 0 });
  const contentHeight = useSharedValue({ dataKey, height: 0 });
  const viewportHeight = useSharedValue(0);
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
    scrollOffset,
    scrollToMessage,
    searchTargetRef,
  } = useTranscriptScroll({
    memory,
    bottomAccessoryHeight,
    contentHeight,
    contentTopInset,
    dataKey,
    enteringMessageId,
    initialLayoutReady,
    initialScrollTarget,
    hasNewerMessages,
    isKeyboardDismissPending,
    keyboardLift,
    listRef,
    messages,
    onReady,
    onTargetRestored,
    onReturnToLatest,
    viewportHeight,
    visualBottomInset: scrollButtonBottom,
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
  const getVisibleRowSnapshot = useCommittedCallback(() => {
    const state = listRef.current?.getState();
    if (!state) return null;

    const rows: TranscriptVisibleRow[] = [];
    const data: readonly T[] = state.data;
    const start = Math.max(0, state.startBuffered);
    const end = Math.min(data.length - 1, state.endBuffered);
    // LegendList positions start after the header and content padding.
    const leadingSpace = contentTopInset + MESSAGE_LIST_TOP_PADDING;
    for (let index = start; index <= end; index++) {
      const top = state.positionAtIndex(index) + leadingSpace;
      const size = state.sizeAtIndex(index);
      if (Number.isFinite(top) && Number.isFinite(size) && size > 0) {
        rows.push({ id: data[index]!.id, top, bottom: top + size });
      }
    }
    return { dataKey, scrollOffset: state.scroll, viewportHeight: state.scrollLength, rows };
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
        void listRef.current?.scrollToOffset({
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
  // Pass one stable bridge to the UI runtime. An older scroll callback must not
  // retain the list render that created it when the follow state changes.
  const syncLiveTailVisibility = useCommittedCallback(
    (key: string | undefined, isInView: boolean) => {
      liveTailRef.current?.setInView(key, isInView);
    },
  );
  const isLiveTailInView = useSharedValue({ dataKey, isInView: true });
  const handleListContentSizeChange = useCallback(
    (_width: number, height: number) => {
      const current = lastContentSize.current;
      if (current.dataKey === dataKey && current.height === height) return;
      const measurement = { dataKey, height };
      lastContentSize.current = measurement;
      contentHeight.set(measurement);
      handleContentSizeChange();
    },
    [contentHeight, dataKey, handleContentSizeChange],
  );
  const handleListLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      viewportHeight.set(height);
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
  const tail = messages.at(-1);
  // Keep the answer's existing bottom padding below the footer without adding
  // that padding to the list's measured content length a second time.
  const assistantFooterStyle = useMemo(
    () => ({
      paddingHorizontal: rowInsets?.horizontal ?? MESSAGE_ROW_HORIZONTAL_PADDING,
      top: -(rowInsets?.assistant ?? MESSAGE_ROW_VERTICAL_PADDING.assistant),
    }),
    [rowInsets],
  );
  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: contentBottomInset,
      paddingTop: MESSAGE_LIST_TOP_PADDING,
    }),
    [contentBottomInset],
  );
  const searchId =
    typeof initialScrollTarget === 'object' && initialScrollTarget.match
      ? initialScrollTarget.messageId
      : undefined;
  const renderMessageRow = useCallback(
    ({ extraData: rowExtraData, item }: LegendListRenderItemProps<T>) => {
      const row = (
        <Row role={item.role} insets={rowInsets}>
          {renderRow(item, rowExtraData)}
        </Row>
      );
      return item.id === searchId ? <SearchTarget ref={searchTargetRef}>{row}</SearchTarget> : row;
    },
    [renderRow, rowInsets, searchId, searchTargetRef],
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
        <ContentStack size="fill" testID={testID}>
          <ContentProvider>
            <ScrollInteractionBoundary
              // Give each window its own scroll boundary and list: LegendList calls set$('readyToRender')
              // during render on dataKey changes, triggering React's "Cannot update a component while
              // rendering a different component" warning, and an unmounting ScrollView may omit scroll-end.
              key={dataKey ?? 'live'}
              onMomentumScrollBegin={handleMomentumScrollBegin}
              onMomentumScrollEnd={handleMomentumScrollEnd}
              onScrollBeginDrag={handleScrollBeginDrag}
              onScrollEndDrag={handleScrollEndDrag}
              onTouchStart={handleTouchStart}
            >
              {(scrollHandlers) => (
                <KeyboardAwareLegendList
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
                  getItemType={getItemType}
                  itemsAreEqual={itemsAreEqual}
                  keyExtractor={keyExtractor}
                  keyboardDismissMode="on-drag"
                  keyboardLiftBehavior={isFollowing ? 'persistent' : 'never'}
                  keyboardOffset={keyboardOffset}
                  keyboardShouldPersistTaps={keyboardShouldPersistTaps}
                  ListHeaderComponent={listHeader}
                  ListFooterComponent={
                    !selection && tail && assistantFooter ? (
                      <TranscriptFooter listRef={listRef} tailKey={keyExtractor(tail)}>
                        {assistantFooter}
                      </TranscriptFooter>
                    ) : undefined
                  }
                  ListFooterComponentStyle={assistantFooterStyle}
                  {...(!dataKey ? { initialScrollAtEnd: true } : {})}
                  maintainVisibleContentPosition={maintainVisibleContentPosition}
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
              )}
            </ScrollInteractionBoundary>
          </ContentProvider>
          <MessageListScrollToBottom
            bottomAccessoryHeight={bottomAccessoryHeight}
            contentHeight={contentHeight}
            dataKey={dataKey}
            hasMessages={messages.length > 0}
            hasNewerMessages={hasNewerMessages}
            isFollowing={isFollowing}
            isKeyboardTransitioning={isKeyboardTransitioning}
            keyboardLift={keyboardLift}
            label={scrollToBottomLabel}
            onPress={handleScrollToEnd}
            scrollButtonBottom={scrollButtonBottom}
            scrollOffset={scrollOffset}
            viewportHeight={viewportHeight}
          />
        </ContentStack>
      </MessageListLiveTailProvider>
    </MessageListDisclosureProvider>
  );
}
