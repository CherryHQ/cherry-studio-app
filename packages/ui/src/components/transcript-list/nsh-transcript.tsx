import {
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import {
  createTranscriptChannel,
  NativeMessage,
  NativeTranscript,
  parseTranscriptEvent,
} from '../../../../../modules/nsh-transcript';
import { DockSpacer } from '../../layout/keyboard-spacer';
import {
  MessageListLiveTailProvider,
  type MessageListLiveTailHandle,
} from '../../layout/message-list-live-tail';
import { useCommittedCallback } from '../../utils/use-committed-callback';
import { ScrollToBottomButton } from '../scroll-to-bottom-button';
import { Row } from './row';
import type { TranscriptItem } from './types';

export type NshTranscriptHandle = { scrollToMessage: (id: string) => Promise<boolean> };
export const isNshTranscriptAvailable = NativeTranscript !== null && NativeMessage !== null;

const fill = { flex: 1 };
// Yoga measures at the reader width. The native slot owns placement inside the scrolling cell.
const inlineFrame = { position: 'absolute', top: 0, left: 0, right: 0 } as const;
// NSH allows 10 s for initial evaluation and 2 s per callback. Recover if no error or ack arrives.
const RESPONSE_TIMEOUT_MS = 12_000;

type Props<T extends TranscriptItem> = {
  messages: readonly T[];
  keyExtractor: (item: T) => string;
  renderRow: (item: T) => ReactNode;
  ref?: Ref<NshTranscriptHandle>;
  initialMessageId?: string;
  initialOffset?: number;
  scrollProgress: SharedValue<number>;
  enteringMessageId?: string;
  scrollToBottom: string;
  contentTopInset: number;
  contentBottomInset: number;
  dockHeight: SharedValue<number>;
  onReady: () => void;
  onPosition: (id: string | undefined, offset: number) => void;
  onLoadOlder?: () => void;
  onFailure: () => void;
};

export function NshTranscript<T extends TranscriptItem>({
  ref,
  messages,
  keyExtractor,
  renderRow,
  scrollProgress,
  initialMessageId,
  initialOffset,
  enteringMessageId,
  scrollToBottom,
  contentTopInset,
  contentBottomInset,
  dockHeight,
  onReady,
  onPosition,
  onLoadOlder,
  onFailure,
}: Props<T>) {
  const liveTailRef = useRef<MessageListLiveTailHandle>(null);
  // List cells can use a stable branch key while scroll memory tracks the selected message ID.
  const [initialKey] = useState(() => {
    const message = initialMessageId && messages.find((item) => item.id === initialMessageId);
    return message ? keyExtractor(message) : undefined;
  });
  const [atBottom, setAtBottom] = useState(!initialKey);
  const byKey = useMemo(
    () => new Map(messages.map((message) => [keyExtractor(message), message])),
    [messages, keyExtractor],
  );
  const order = useMemo(() => Array.from(byKey.keys()), [byKey]);
  const [packet, setPacket] = useState('');
  const [active, setActive] = useState(() => AppState.currentState === 'active');
  const [channel] = useState(() => createTranscriptChannel(setPacket));
  const retired = useRef(false);
  const fail = useCommittedCallback(() => {
    if (retired.current) return;
    retired.current = true;
    channel.cancelJump();
    onFailure();
  });

  const scrollToMessage = useCommittedCallback((id: string) => {
    const message = messages.find((item) => item.id === id);
    return !retired.current && message
      ? channel.scrollToMessage(keyExtractor(message))
      : Promise.resolve(false);
  });
  useImperativeHandle(ref, () => ({ scrollToMessage }), [scrollToMessage]);
  useLayoutEffect(() => {
    retired.current = false;
    return () => {
      retired.current = true;
      channel.cancelJump();
    };
  }, [channel]);
  useLayoutEffect(() => {
    channel.offer({
      order,
      insets: { top: contentTopInset, bottom: contentBottomInset },
      initialMessageId: initialKey,
      initialOffset,
      enteringMessageId,
    });
  }, [
    channel,
    enteringMessageId,
    initialKey,
    initialOffset,
    order,
    contentBottomInset,
    contentTopInset,
  ]);

  const [mountedIds, setMountedIds] = useState<string[]>([]);
  const receive = useCommittedCallback(({ nativeEvent }: { nativeEvent: { data: string } }) => {
    if (retired.current) return;
    const event = parseTranscriptEvent(nativeEvent.data);
    if (!event) return;
    switch (event.kind) {
      case 'applied':
        if (channel.acknowledge(event.sequence, event.reached) && event.sequence === 1) onReady();
        break;
      case 'older':
        onLoadOlder?.();
        break;
      case 'mounted':
        setMountedIds([...new Set(event.ids.filter((id) => byKey.has(id)))]);
        break;
      case 'position':
        if (!event.id || byKey.has(event.id)) {
          setAtBottom(!event.id);
          liveTailRef.current?.setInView(undefined, event.tailVisible);
          scrollProgress.set(event.progress);
          onPosition(byKey.get(event.id)?.id, event.offset);
        }
        break;
    }
  });

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setActive(state === 'active'),
    );
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!active || !packet || !channel.waiting) return;
    const timer = setTimeout(() => {
      if (channel.waiting && AppState.currentState === 'active') fail();
    }, RESPONSE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [active, channel, fail, packet]);

  return (
    <View className="min-h-0 flex-1">
      <MessageListLiveTailProvider ref={liveTailRef}>
        {NativeTranscript && packet ? (
          <NativeTranscript
            style={fill}
            packet={packet}
            testID="chat-nsh-transcript"
            onTranscript={receive}
            onFailure={fail}
          >
            {mountedIds.map((id) => {
              const message = byKey.get(id);
              if (!NativeMessage || !message) return null;
              return (
                <NativeMessage key={id} messageId={id} style={inlineFrame}>
                  <Row role={message.role} insets={undefined}>
                    {renderRow(message)}
                  </Row>
                </NativeMessage>
              );
            })}
          </NativeTranscript>
        ) : null}
      </MessageListLiveTailProvider>
      <ScrollToBottomButton
        accessibilityLabel={scrollToBottom}
        bottomAccessoryHeight={dockHeight}
        gap={12}
        isAtBottom={atBottom}
        onPress={channel.scrollToEnd}
      />
      <DockSpacer height={dockHeight} />
    </View>
  );
}
