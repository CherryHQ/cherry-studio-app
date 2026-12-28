import {
  LegendList,
  type LegendListRef,
  type LegendListRenderItemProps,
  type MaintainScrollAtEndOptions,
} from '@legendapp/list/react-native';
import { use, useCallback, useEffect, useRef } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, StyleSheet, Text } from 'react-native';

import { INLINE_SCROLL_INSETS } from '../../../../layout/spacing';
import { useLiveReducedMotion } from '../../../../motion-preferences';
import { splitTextBlocks } from '../../../../utils/text-blocks';
import { MessagePartSectionBody } from '../message-part-sections';
import { MessagePartStreamingContext } from '../message-part-streaming-context';

const AUTO_SCROLL_BOTTOM_THRESHOLD = 24;
const AUTO_SCROLL_ANIMATED: MaintainScrollAtEndOptions = {
  animated: true,
  on: { dataChange: true, itemLayout: true, layout: true },
};
const AUTO_SCROLL_INSTANT: MaintainScrollAtEndOptions = {
  animated: false,
  on: { dataChange: true, itemLayout: true, layout: true },
};

/** Bounded native text blocks; the section's copy action retains the complete original value. */
export function MessagePartTextBody({
  autoScroll,
  variant = 'default',
  value,
}: {
  autoScroll?: boolean;
  variant?: 'default' | 'preview';
  value: string;
}) {
  const blocks = splitTextBlocks(value);
  const parentStreaming = use(MessagePartStreamingContext);
  const reducedMotion = useLiveReducedMotion();
  const shouldAutoScroll = autoScroll ?? (variant === 'preview' && parentStreaming === true);
  const listRef = useRef<LegendListRef>(null);
  const pinnedToBottomRef = useRef(true);
  const userScrollingRef = useRef(false);
  const wasAutoScrollingRef = useRef(shouldAutoScroll);

  useEffect(() => {
    if (shouldAutoScroll && !wasAutoScrollingRef.current) {
      pinnedToBottomRef.current = true;
    }
    wasAutoScrollingRef.current = shouldAutoScroll;
  }, [shouldAutoScroll]);

  const handleScrollBeginDrag = useCallback(() => {
    userScrollingRef.current = true;
  }, []);

  const handleScrollEndDrag = useCallback((event?: NativeSyntheticEvent<NativeScrollEvent>) => {
    const velocityY = event?.nativeEvent?.velocity?.y ?? 0;
    if (Math.abs(velocityY) === 0) {
      userScrollingRef.current = false;
    }
  }, []);

  const handleMomentumScrollBegin = useCallback(() => {
    userScrollingRef.current = true;
  }, []);

  const handleMomentumScrollEnd = useCallback(() => {
    userScrollingRef.current = false;
  }, []);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    if (distanceFromBottom <= AUTO_SCROLL_BOTTOM_THRESHOLD) {
      pinnedToBottomRef.current = true;
    } else if (userScrollingRef.current) {
      pinnedToBottomRef.current = false;
    }
  }, []);

  const handleContentSizeChange = useCallback(() => {
    if (!shouldAutoScroll || !pinnedToBottomRef.current) return;
    void listRef.current?.scrollToEnd({ animated: !reducedMotion });
  }, [reducedMotion, shouldAutoScroll]);

  const maintainScrollAtEnd = shouldAutoScroll
    ? reducedMotion
      ? AUTO_SCROLL_INSTANT
      : AUTO_SCROLL_ANIMATED
    : false;

  return (
    <MessagePartSectionBody>
      {variant === 'default' && blocks.length === 1 ? (
        <TextBlock selectable value={value} />
      ) : (
        <LegendList
          ref={listRef}
          contentContainerStyle={INLINE_SCROLL_INSETS.content}
          data={blocks}
          estimatedItemSize={480}
          extraData={variant}
          initialScrollAtEnd={shouldAutoScroll}
          keyExtractor={blockKeyExtractor}
          maintainScrollAtEnd={maintainScrollAtEnd}
          maintainScrollAtEndThreshold={0.2}
          nestedScrollEnabled
          onContentSizeChange={handleContentSizeChange}
          onMomentumScrollBegin={handleMomentumScrollBegin}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onScroll={handleScroll}
          onScrollBeginDrag={handleScrollBeginDrag}
          onScrollEndDrag={handleScrollEndDrag}
          // A native selection belongs to one block and must not follow a recycled text view.
          recycleItems={false}
          renderItem={renderTextBlock}
          scrollEventThrottle={16}
          scrollsToTop={false}
          showsVerticalScrollIndicator
          style={styles.viewport}
        />
      )}
    </MessagePartSectionBody>
  );
}

function TextBlock({ selectable, value }: { selectable: boolean; value: string }) {
  return (
    <Text className="text-base text-foreground" selectable={selectable}>
      {value}
    </Text>
  );
}

function renderTextBlock({ extraData, item }: LegendListRenderItemProps<string>) {
  return <TextBlock selectable={extraData !== 'preview'} value={item} />;
}

// Blocks stay in source order; updates replace their text, never reorder it.
function blockKeyExtractor(_block: string, index: number) {
  return String(index);
}

const styles = StyleSheet.create({
  viewport: { ...INLINE_SCROLL_INSETS.viewport, height: 192 },
});
