import {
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
  NativeTranscript,
  parseTranscriptEvent,
  type TranscriptAction,
  type TranscriptLabels,
  type TranscriptAppearance,
  type TranscriptRow,
} from '../../../../../modules/nsh-transcript';
import { DockSpacer } from '../../layout/keyboard-spacer';
import { resolveTypographyScale } from '../../utils/typography-scale';
import { useCommittedCallback } from '../../utils/use-committed-callback';
import { useThemeColor } from '../../utils/use-theme-color';

export type NshTranscriptRow = TranscriptRow;
export type NshTranscriptAction = TranscriptAction;
export type NshTranscriptLabels = TranscriptLabels;
export type NshTranscriptHandle = { scrollToMessage: (id: string) => Promise<boolean> };
export const isNshTranscriptAvailable = NativeTranscript !== null;

const defaultScale = resolveTypographyScale(0);
const fill = { flex: 1 };
// NSH allows 10 s for initial evaluation and 2 s per callback. Recover if no error or ack arrives.
const RESPONSE_TIMEOUT_MS = 12_000;

type Props = {
  rows: readonly TranscriptRow[];
  ref?: Ref<NshTranscriptHandle>;
  initialMessageId?: string;
  initialOffset?: number;
  scrollProgress: SharedValue<number>;
  avatar?: string;
  labels: TranscriptLabels;
  autoCollapse: boolean;
  busy: boolean;
  enteringMessageId?: string;
  assistant: string;
  showDetails: string;
  scrollToBottom: string;
  contentTopInset: number;
  contentBottomInset: number;
  dockHeight: SharedValue<number>;
  onReady: () => void;
  onPosition: (id: string | undefined, offset: number) => void;
  onLoadOlder?: () => void;
  onAction: (action: TranscriptAction) => void;
  onVisibleContent: (content: { images: string[]; reasoning: string[] }) => void;
  onFailure: () => void;
};

export function NshTranscript({
  ref,
  rows,
  scrollProgress,
  initialMessageId,
  initialOffset,
  avatar,
  labels,
  busy,
  autoCollapse,
  enteringMessageId,
  assistant,
  showDetails,
  scrollToBottom,
  contentTopInset,
  contentBottomInset,
  dockHeight,
  onReady,
  onPosition,
  onLoadOlder,
  onAction,
  onVisibleContent,
  onFailure,
}: Props) {
  const [background, foreground, muted, bubble, secondary, link, destructive] = useThemeColor([
    'chat-background',
    'foreground',
    'muted-foreground',
    'chat-user',
    'secondary',
    'link',
    'destructive',
  ]);
  const { fontSize, lineHeight } = useResolveClassNames('text-base');
  const { fontSize: captionSize } = useResolveClassNames('text-xs');
  const appearance = useMemo<TranscriptAppearance>(
    () => ({
      background,
      foreground,
      destructive,
      muted,
      bubble,
      secondary,
      link,
      fontSize: fontSize ?? defaultScale.base.fontSize,
      lineHeight: lineHeight ?? defaultScale.base.lineHeight,
      captionSize: captionSize ?? defaultScale.xs.fontSize,
      assistant,
      avatar,
      labels,
      autoCollapse,
      busy,
      showDetails,
      scrollToBottom,
    }),
    [
      assistant,
      avatar,
      autoCollapse,
      busy,
      labels,
      background,
      bubble,
      captionSize,
      fontSize,
      foreground,
      destructive,
      lineHeight,
      link,
      muted,
      scrollToBottom,
      secondary,
      showDetails,
    ],
  );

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

  useImperativeHandle(
    ref,
    () => ({
      scrollToMessage: (id) =>
        retired.current ? Promise.resolve(false) : channel.scrollToMessage(id),
    }),
    [channel],
  );
  useLayoutEffect(() => {
    retired.current = false;
    return () => {
      retired.current = true;
      channel.cancelJump();
    };
  }, [channel]);
  useLayoutEffect(() => {
    channel.offer({ rows, appearance, initialMessageId, initialOffset, enteringMessageId });
  }, [appearance, channel, enteringMessageId, initialMessageId, initialOffset, rows]);

  const ids = useMemo(() => new Set(rows.map((row) => row.id)), [rows]);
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
      case 'visible':
        onVisibleContent({
          images: event.images.filter((id) => ids.has(id)),
          reasoning: event.reasoning.filter((id) => ids.has(id)),
        });
        break;
      case 'position':
        if (!event.id || ids.has(event.id)) {
          scrollProgress.set(event.progress);
          onPosition(event.id || undefined, event.offset);
        }
        break;
      default:
        if (ids.has(event.id)) onAction(event);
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
    <View
      className="min-h-0 flex-1"
      style={{ paddingTop: contentTopInset, paddingBottom: contentBottomInset }}
    >
      {NativeTranscript && packet ? (
        <NativeTranscript
          style={fill}
          packet={packet}
          testID="chat-nsh-transcript"
          onTranscript={receive}
          onFailure={fail}
        />
      ) : null}
      <DockSpacer height={dockHeight} />
    </View>
  );
}
