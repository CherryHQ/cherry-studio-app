import { type PropsWithChildren, type Ref, useImperativeHandle, useRef, useState } from 'react';
import { View, type ViewInstance } from 'react-native';
import Animated from 'react-native-reanimated';

import { fadeExit } from '../../../motion';
import {
  locateMessageText,
  type MessageTextMatch,
  type TextRect,
} from '../../message-row/message-selection';

export type SearchTargetHandle = {
  locate(match: MessageTextMatch): ReturnType<typeof locateMessageText>;
  show(rects: TextRect[]): void;
  clear(): void;
};

/** Only the row opened from a search result owns this overlay. It never changes text layout. */
export function SearchTarget({
  children,
  ref,
}: PropsWithChildren<{ ref: Ref<SearchTargetHandle> }>) {
  const row = useRef<ViewInstance>(null);
  const [rects, setRects] = useState<TextRect[]>();
  useImperativeHandle(
    ref,
    () => ({
      locate: (match) => locateMessageText(row.current, match),
      show: setRects,
      clear: () => setRects(undefined),
    }),
    [],
  );
  return (
    <View collapsable={false} ref={row}>
      {children}
      {rects?.map((rect) => (
        <Animated.View
          key={`${rect.top}:${rect.left}`}
          className="absolute rounded-xs bg-primary/20"
          exiting={fadeExit}
          pointerEvents="none"
          style={rect}
        />
      ))}
    </View>
  );
}
