import { type PropsWithChildren, useRef, use, createContext } from 'react';
import {
  ScrollView,
  type ScrollViewInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

/** How far past the top an iOS reader pulls before letting go closes the layer. */
const PULL_CLOSE_DISTANCE = 72;
/** Within this distance of the end, a running answer keeps its newest text in view. */
const FOLLOW_SLOP = 24;

export const ReaderCloseContext = createContext<(() => void) | null>(null);

export function AnswerPage({ children, isRunning }: PropsWithChildren<{ isRunning: boolean }>) {
  const onPullClose = use(ReaderCloseContext);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const isAtEnd = useRef(true);
  const handleScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    isAtEnd.current =
      contentOffset.y + layoutMeasurement.height >= contentSize.height - FOLLOW_SLOP;
  };
  return (
    <ScrollView
      contentContainerClassName="px-4 pt-3 pb-6"
      onContentSizeChange={() => {
        if (isRunning && isAtEnd.current) scrollRef.current?.scrollToEnd({ animated: false });
      }}
      onScroll={handleScroll}
      onScrollEndDrag={({ nativeEvent }) => {
        if (nativeEvent.contentOffset.y < -PULL_CLOSE_DISTANCE) onPullClose?.();
      }}
      ref={scrollRef}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}
