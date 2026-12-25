import {
  createContext,
  Fragment,
  type PropsWithChildren,
  type ReactNode,
  use,
  useId,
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
import { useResolveClassNames } from 'uniwind';

import {
  createTranscriptChannel,
  type TranscriptRow,
  type TranscriptPart,
  type TranscriptAppearance,
  NativeTranscript,
  type NativeTranscriptSession,
  parseTranscriptEvent,
  useNativeTranscriptSession,
} from '../../../../../../modules/nsh-transcript';
import { DockSpacer } from '../../../layout/keyboard-spacer';
import {
  MessageListLiveTailProvider,
  type MessageListLiveTailHandle,
} from '../../../layout/message-list-live-tail';
import { resolveTypographyScale } from '../../../utils/typography-scale';
import { useCommittedCallback } from '../../../utils/use-committed-callback';
import { useThemeColor } from '../../../utils/use-theme-color';
import { ScrollToBottomButton } from '../../scroll-to-bottom-button';
import { MESSAGE_GLYPH_SIZE } from '../../typography/glyph';
import type { TranscriptItem, TranscriptListOptions } from '../types';

export type NshTranscriptRow = TranscriptRow;
export type NshTranscriptPart = TranscriptPart;
export type NshPartBinding = ReturnType<typeof createTranscriptChannel>['bindPart'];
export type NshRowBinding = ReturnType<typeof createTranscriptChannel>['bind'];
export type NshTranscriptHandle = { scrollToMessage: (id: string) => Promise<boolean> };
export const isNshTranscriptAvailable = NativeTranscript !== null;

const SessionContext = createContext<{ reader: NativeTranscriptSession; reset: () => void } | null>(
  null,
);

// The screen outlives the conversation's keyed composer and message action providers.
// Only the native engine is shared across windows. Row subscriptions remain under their own providers.
function ScreenSession({ enabled, children }: PropsWithChildren<{ enabled: boolean }>) {
  const [revision, setRevision] = useState(0);
  const reader = useNativeTranscriptSession(enabled, revision);
  const session = useMemo(
    () => (enabled ? { reader, reset: () => setRevision((n) => n + 1) } : null),
    [enabled, reader],
  );
  return <SessionContext value={session}>{children}</SessionContext>;
}

export const NshTranscriptScope = isNshTranscriptAvailable
  ? ScreenSession
  : ({ children }: PropsWithChildren<{ enabled: boolean }>) => children;

export function useNshTranscriptSession() {
  return use(SessionContext);
}

const fill = { flex: 1 };
const defaultScale = resolveTypographyScale(0);
function useAppearance() {
  const [foreground, muted, bubble, secondary, primary, destructive, success] = useThemeColor([
    'foreground',
    'muted-foreground',
    'chat-user',
    'secondary',
    'primary',
    'destructive',
    'success',
  ]);
  const { fontSize, lineHeight } = useResolveClassNames('text-base');
  const { fontSize: captionSize } = useResolveClassNames('text-xs');
  return useMemo<TranscriptAppearance>(
    () => ({
      foreground,
      muted,
      bubble,
      secondary,
      primary,
      destructive,
      success,
      fontSize: fontSize ?? defaultScale.base.fontSize,
      lineHeight: lineHeight ?? defaultScale.base.lineHeight,
      captionSize: captionSize ?? defaultScale.xs.fontSize,
      glyphSize: MESSAGE_GLYPH_SIZE,
    }),
    [
      foreground,
      muted,
      bubble,
      secondary,
      primary,
      destructive,
      success,
      fontSize,
      lineHeight,
      captionSize,
    ],
  );
}

// NSH allows 10 s for initial evaluation and 2 s per callback. Recover if no error or ack arrives.
const RESPONSE_TIMEOUT_MS = 12_000;

type Props<T extends TranscriptItem> = Pick<
  TranscriptListOptions,
  'hasNewerMessages' | 'onReturnToLatest'
> & {
  messages: readonly T[];
  keyExtractor: (item: T) => string;
  renderSubscription: (item: T, bind: NshRowBinding, bindPart: NshPartBinding) => ReactNode;
  ref?: Ref<NshTranscriptHandle>;
  initialMessageId?: string;
  initialOffset?: number;
  scrollProgress: SharedValue<number>;
  enteringMessageId?: string;
  scrollToBottom: string;
  contentTopInset: number;
  contentBottomInset: number;
  dockHeight: SharedValue<number>;
  onReady: (reached?: string) => void;
  onPosition: (id: string | undefined, offset: number) => void;
  onLoadOlder?: () => void;
  onLoadNewer?: () => void;
  onFailure: () => void;
};

export function NshTranscript<T extends TranscriptItem>({
  ref,
  messages,
  keyExtractor,
  renderSubscription,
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
  onLoadNewer,
  hasNewerMessages,
  onReturnToLatest,
  onFailure,
}: Props<T>) {
  const session = useNshTranscriptSession();
  const appearance = useAppearance();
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
  const windowId = useId();
  const [channel] = useState(() => createTranscriptChannel(windowId, setPacket));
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
      appearance,
      order,
      insets: { top: contentTopInset, bottom: contentBottomInset },
      initialMessageId: initialKey,
      initialOffset,
      enteringMessageId,
    });
  }, [
    appearance,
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
    const event = parseTranscriptEvent(nativeEvent.data, windowId);
    if (!event) return;
    switch (event.kind) {
      case 'applied':
        if (channel.acknowledge(event.sequence, event.reached) && event.sequence === 1) {
          onReady(event.reached ? byKey.get(event.reached)?.id : undefined);
        }
        break;
      case 'older':
        onLoadOlder?.();
        break;
      case 'newer':
        if (hasNewerMessages) onLoadNewer?.();
        break;
      case 'action':
        if (byKey.has(event.id))
          channel.invoke(event.id, event.revision, event.action, event.part, event.value);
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
        {NativeTranscript && session && packet ? (
          <NativeTranscript
            style={fill}
            session={session.reader}
            packet={packet}
            testID="chat-nsh-transcript"
            onTranscript={receive}
            onFailure={fail}
          />
        ) : null}
        {mountedIds.map((key) => {
          const message = byKey.get(key);
          return message ? (
            <Fragment key={key}>
              {renderSubscription(message, channel.bind, channel.bindPart)}
            </Fragment>
          ) : null;
        })}
      </MessageListLiveTailProvider>
      <ScrollToBottomButton
        accessibilityLabel={scrollToBottom}
        bottomAccessoryHeight={dockHeight}
        gap={12}
        isAtBottom={atBottom && !hasNewerMessages}
        onPress={onReturnToLatest ?? channel.scrollToEnd}
      />
      <DockSpacer height={dockHeight} />
    </View>
  );
}
