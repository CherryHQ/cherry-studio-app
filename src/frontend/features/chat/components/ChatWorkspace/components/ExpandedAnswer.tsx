import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  BackgroundPressExclusion,
  Button,
  ContextMenuExclusion,
  Skeleton,
  useComposerExpansion,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { duration, easing, spring } from '@cherrystudio/ui/motion';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import {
  type PropsWithChildren,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { useResolveClassNames } from 'uniwind';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { AiFailureModelSwitchContext } from '@/frontend/components/AiFailure';
import { ModelAvatar } from '@/frontend/components/Avatar';
import {
  AssistantMessage,
  type MessageListItem,
  MessageSelectionActionProvider,
  useMessageSelectionAction,
} from '@/frontend/components/Message';
import { useAfterNextFrame } from '@/frontend/hooks/useNextFrame';

import { useAgentAnswers } from '../../../runtime';
import { ConversationMessageContent } from '../../ConversationMessageContent';
import {
  useFullScreenLayer,
  useFullScreenLayerProgress,
  useIsFullScreenLayerPresented,
} from '../../FullScreenLayer';
import { useAssistantMessageActions } from '../context/AssistantMessageActionsProvider';
import { useChatMessageRow } from '../context/ChatMessageRowContext';
import { useChatSessionId } from '../context/ChatSessionContext';
import {
  type AnswerFrame,
  ExpandAnswerContextProvider,
  type ExpandAnswerRequest,
  measureFrame,
} from '../context/ExpandAnswerContext';
import { MessageTranslationContent } from '../translation/MessageTranslation';
import { AssistantMessageToolbar } from './AssistantMessageToolbar';
import { AnswerDots, AnswerStatus, useAnswerGroup } from './MessageAnswerCards';

/**
 * Past this point of growing the layer covers screen chrome (header and floating dock), and
 * shrinking back below it returns them, so they come and go inside the motion instead of after it.
 */
const COVER_PROGRESS = 0.5;
/**
 * `spring.settle` reaches ~99% in ~420ms, whereas Reanimated 4's default `energyThreshold` (6e-9)
 * keeps the closing spring alive in an invisible tail until ~786ms. Settling at 2e-4 matches the
 * ~420ms visual landing (progress ~0.01, card opacity ~3.5%) without cutting the motion short.
 */
const CLOSE_SPRING = {
  ...spring.settle,
  energyThreshold: 2e-4,
  reduceMotion: ReduceMotion.Never,
} as const;
/** How far past the top an iOS reader pulls before letting go closes the layer. */
const PULL_CLOSE_DISTANCE = 72;
/** Within this distance of the end, a running answer keeps its newest text in view. */
const FOLLOW_SLOP = 24;

/**
 * Hosts the answer opened from a card. The layer sits beside the transcript inside the
 * workspace's providers, so the answer renders with the same actions, attachments and
 * translations as its row; the screen hides its header and raises this region above the
 * composer while it is shown.
 */
export function ExpandedAnswerProvider({
  children,
  messages,
  renderUsage,
}: PropsWithChildren<{
  messages: readonly MessageListItem[];
  renderUsage: ((message: MessageListItem) => ReactNode) | undefined;
}>) {
  const [expanded, setExpanded] = useState<{
    request: ExpandAnswerRequest;
    selectionRejected: boolean;
  }>();
  const request = expanded?.request;
  const row = useMemo(
    () =>
      request
        ? messages.find(
            (message) =>
              message.role === 'assistant' &&
              message.branch?.siblings.some((sibling) => sibling.id === request.id),
          )
        : undefined,
    [messages, request],
  );
  // Losing the branch closes the layer instead of letting it reopen on a later transcript.
  if (request && !row) setExpanded(undefined);
  // The region grows over the composer while an answer is open; the transcript keeps its size so
  // nothing under the layer moves.
  const [transcriptHeight, setTranscriptHeight] = useState<number>();
  const fixedTranscriptHeight = request ? transcriptHeight : undefined;
  const composerInset = useComposerExpansion()?.meta.contentInset;
  const hasFullScreenLayer = Boolean(useFullScreenLayerProgress());
  const isFullScreenLayerPresented = useIsFullScreenLayerPresented();
  // Clip only while the elevated workspace sits above the composer. Releasing the layer clears
  // the clip a frame before `onClosed` frees the inner viewport, avoiding a transient shrink.
  const clippedTranscriptHeight =
    fixedTranscriptHeight && (!hasFullScreenLayer || isFullScreenLayerPresented)
      ? fixedTranscriptHeight
      : undefined;
  // The elevated workspace also contains the transcript's background. Clip it above the composer
  // so shrinking the answer reveals the input before the layer's closing spring has finished.
  // Return a concrete value when unclipped: Reanimated drops `undefined` keys across JSI
  // (`JSIDynamic.cpp`), leaving the last numeric `maxHeight` stuck in native updates and
  // `settledStyle` after closing.
  const transcriptClipStyle = useAnimatedStyle(() => ({
    // eslint-disable-next-line cherry-motion/no-layout-animated-style -- Clip the transcript above the live composer without resizing its scroll viewport.
    maxHeight: clippedTranscriptHeight
      ? Math.max(0, clippedTranscriptHeight - (composerInset?.get() ?? 0))
      : UNCLIPPED_MAX_HEIGHT,
  }));
  const expand = useCallback((next: ExpandAnswerRequest) => {
    Keyboard.dismiss();
    const candidate = { request: next, selectionRejected: false };
    setExpanded((current) => current ?? candidate);
    void next.selection?.then((applied) => {
      if (!applied) {
        setExpanded((current) =>
          current === candidate ? { ...candidate, selectionRejected: true } : current,
        );
      }
    });
  }, []);
  const close = useCallback(() => setExpanded(undefined), []);
  return (
    <ExpandAnswerContextProvider value={expand}>
      {/* Measure the unclipped workspace height here so a clipped frame can never overwrite the
          resting baseline used on subsequent opens. */}
      <ContentStack
        accessibilityElementsHidden={Boolean(request)}
        size="fill"
        importantForAccessibility={request ? 'no-hide-descendants' : 'auto'}
        onLayout={(event) => {
          if (!request) setTranscriptHeight(event.nativeEvent.layout.height);
        }}
      >
        <Animated.View
          className={clippedTranscriptHeight ? 'flex-1 overflow-hidden' : 'flex-1'}
          style={transcriptClipStyle}
        >
          {/* Clipping must not resize the list's viewport or move the card it returns to. */}
          <View
            className={fixedTranscriptHeight ? undefined : 'flex-1'}
            style={fixedTranscriptHeight ? { height: fixedTranscriptHeight } : undefined}
          >
            {children}
          </View>
        </Animated.View>
      </ContentStack>
      {expanded && row ? (
        <ExpandedAnswer
          row={row}
          selectionRejected={expanded.selectionRejected}
          onClosed={close}
          renderUsage={renderUsage}
          request={expanded.request}
        />
      ) : null}
    </ExpandAnswerContextProvider>
  );
}

/**
 * The opened answer, grown from its card to cover the screen. Its model and place among the
 * answers stay at the top and its actions at the bottom; swiping across moves to another answer,
 * which then becomes the one the next message continues. Closing shrinks it back onto the card
 * now shown.
 */
function ExpandedAnswer({
  row,
  selectionRejected,
  onClosed,
  renderUsage,
  request,
}: {
  row: MessageListItem;
  selectionRejected: boolean;
  onClosed: () => void;
  renderUsage: ((message: MessageListItem) => ReactNode) | undefined;
  request: ExpandAnswerRequest;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const reduceMotion = useLiveReducedMotion();
  const { selectBranch } = useAssistantMessageActions();
  const sessionId = useChatSessionId();
  // A quote is written in the composer this layer covers, so quoting closes the layer.
  const parentSelectionAction = useMessageSelectionAction();
  const selectionAction = useMemo(
    () =>
      parentSelectionAction && {
        ...parentSelectionAction,
        onPress: (selection: { messageId: string; text: string }) => {
          parentSelectionAction.onPress(selection);
          onClosed();
        },
      },
    [onClosed, parentSelectionAction],
  );
  const siblings = row?.branch?.siblings;
  const ids = useMemo(() => (siblings ?? []).map((sibling) => sibling.id), [siblings]);
  const { answers } = useAgentAnswers(sessionId, ids);
  const group = useAnswerGroup(row, answers);
  // The page moves on release; the row follows once the selection is read back.
  const [choice, setChoice] = useState(() =>
    !selectionRejected && row.id !== request.id ? { from: row.id, to: request.id } : undefined,
  );
  const [seenRejection, setSeenRejection] = useState(selectionRejected);
  if (selectionRejected && !seenRejection) {
    setSeenRejection(true);
    if (choice?.to === request.id) setChoice(undefined);
  }
  // Spent once the row shows it; kept, it would redirect the row's next return to `from`.
  if (row && choice && choice.to === row.id) setChoice(undefined);
  const shownId = row && choice?.from === row.id ? choice.to : row?.id;
  const shownIndex = Math.max(0, ids.indexOf(shownId ?? ''));
  const shown = shownId === row?.id ? row : shownId ? answers.get(shownId) : undefined;

  const { height: windowHeight } = useWindowDimensions();
  const [host, setHost] = useState<AnswerFrame>();
  // The region reaches over the composer only while covered; the layer keeps the screen's height
  // throughout so its content never re-lays out mid-motion.
  const size = host ? { height: windowHeight - host.top, width: host.width } : undefined;
  const [isSettled, setIsSettled] = useState(false);
  const localProgress = useSharedValue(0);
  const progress = useFullScreenLayerProgress() ?? localProgress;
  const origin = useSharedValue<AnswerFrame | null>(null);
  const width = size?.width ?? 0;
  const height = size?.height ?? 0;
  // Android draws its header and composer in the app, so the host stays elevated over the composer
  // from mount until close completes. The floating dock also hides immediately on open so its
  // opaque backdrop never overlaps the growing card, then releases at `COVER_PROGRESS` on close.
  const coversFromStart = Platform.OS === 'android';
  const isClosingRef = useRef(false);
  const [isClosing, setIsClosing] = useState(false);
  const rootRef = useRef<ViewInstance>(null);
  const pagerRef = useRef<ScrollViewInstance>(null);
  const [isCovering, setIsCovering] = useState(false);
  const [isClosed, setIsClosed] = useState(false);
  useFullScreenLayer(
    (coversFromStart || isCovering) && !isClosed,
    ((coversFromStart && !isClosing) || isCovering) && !isClosed,
  );
  useAnimatedReaction(
    () => progress.get() > COVER_PROGRESS,
    (covering, previous) => {
      if (covering !== (previous ?? false)) scheduleOnRN(setIsCovering, covering);
    },
  );

  const select = useCallback(
    (targetId: string) => {
      if (!row || !selectBranch) return;
      const from = row.id;
      setChoice({ from, to: targetId });
      void selectBranch({ messageId: from, targetId }).then((applied) => {
        if (!applied)
          setChoice((current) =>
            current?.from === from && current.to === targetId ? undefined : current,
          );
      });
    },
    [row, selectBranch],
  );
  const measureCard = useCallback(
    async (id: string): Promise<AnswerFrame | undefined> => {
      const [root, card] = await Promise.all([measureFrame(rootRef.current), request.measure(id)]);
      return root && card
        ? {
            height: card.height,
            left: card.left - root.left,
            top: card.top - root.top,
            width: card.width,
          }
        : undefined;
    },
    [request],
  );

  const close = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    setIsClosing(true);
    if (reduceMotion) {
      progress.set(0);
      setIsClosed(true);
      return;
    }
    const shrink = (frame: AnswerFrame | undefined) => {
      origin.set(frame ?? null);
      const done = (finished?: boolean) => {
        'worklet';
        if (finished) scheduleOnRN(setIsClosed, true);
      };
      progress.set(
        frame
          ? withSpring(0, CLOSE_SPRING, done)
          : withTiming(
              0,
              { duration: duration.fast, easing: easing.settle, reduceMotion: ReduceMotion.Never },
              done,
            ),
      );
    };
    if (!shownId) shrink(undefined);
    else void measureCard(shownId).then(shrink);
  }, [measureCard, origin, progress, reduceMotion, shownId]);
  // The screen is released before the layer goes, so its region shrinks back under a layer that has
  // already finished; together they would show the transcript out of place for a frame.
  useAfterNextFrame(isClosed, onClosed);

  const attachRoot = useCallback(
    (view: ViewInstance | null) => {
      rootRef.current = view;
      if (!view) return;
      return () => {
        rootRef.current = null;
        progress.set(0);
      };
    },
    [progress],
  );

  // A route pushed over the chat keeps back for itself; the layer stays open underneath.
  useFocusedBackPress(close);

  const openDuration = useRef<number>(undefined);
  const handleHostLayout = () => {
    if (isClosingRef.current) return;
    const isOpening = !host;
    void Promise.all([
      measureFrame(rootRef.current),
      isOpening && !reduceMotion ? measureCard(request.id) : undefined,
    ]).then(([frame, card]) => {
      if (!frame || isClosingRef.current) return;
      setHost(frame);
      if (!isOpening) return;
      origin.set(card ?? null);
      openDuration.current = card ? duration.slow : duration.fast;
    });
  };
  // Grows once the answer has laid out, so mounting it does not use up the motion's first frames.
  const handleContentLayout = () => {
    if (isClosingRef.current) return;
    const ms = openDuration.current;
    if (ms === undefined) return;
    openDuration.current = undefined;
    if (reduceMotion) {
      progress.set(1);
      setIsSettled(true);
      return;
    }
    progress.set(
      withTiming(
        1,
        { duration: ms, easing: easing.settle, reduceMotion: ReduceMotion.Never },
        (finished) => {
          if (finished) scheduleOnRN(setIsSettled, true);
        },
      ),
    );
  };

  const contentOffset = useMemo(() => ({ x: shownIndex * width, y: 0 }), [shownIndex, width]);

  const { borderRadius } = useResolveClassNames('rounded-2xl');
  const cardRadius = typeof borderRadius === 'number' ? borderRadius : 0;
  const frameStyle = useAnimatedStyle(() => {
    const from = origin.get();
    const value = progress.get();
    const start = from ?? { height, width, left: 0, top: 0 };
    return {
      borderRadius: from ? interpolate(value, [0, 1], [cardRadius, 0], Extrapolation.CLAMP) : 0,
      // eslint-disable-next-line cherry-motion/no-layout-animated-style -- Reveal the fixed-height reader through the measured card clip without scaling text.
      height: interpolate(value, [0, 1], [start.height, height], Extrapolation.CLAMP),
      transform: [
        { translateX: interpolate(value, [0, 1], [start.left, 0], Extrapolation.CLAMP) },
        { translateY: interpolate(value, [0, 1], [start.top, 0], Extrapolation.CLAMP) },
      ],
      // Blends with the card it leaves and lands on, so the card's own text shows through.
      opacity: from ? interpolate(value, [0, 0.3], [0, 1], Extrapolation.CLAMP) : value,
      // eslint-disable-next-line cherry-motion/no-layout-animated-style -- Match the source card clip while the pager retains its final width.
      width: interpolate(value, [0, 1], [start.width, width], Extrapolation.CLAMP),
    };
  });
  const contentStyle = useAnimatedStyle(() => ({
    opacity: origin.get() ? interpolate(progress.get(), [0.2, 1], [0, 1], Extrapolation.CLAMP) : 1,
  }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  // Once a horizontal swipe wins, the drawer must not take over the same touch.
  const pagerGesture = useMemo(() => Gesture.Native().disallowInterruption(true), []);

  // Layout and programmatic scrolls also end; only the reader's own swipe changes the answer.
  const isSwiping = useRef(false);
  const handlePageEnd = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!isSwiping.current || !width) return;
    isSwiping.current = false;
    const target = siblings?.[Math.round(nativeEvent.contentOffset.x / width)];
    if (target && target.id !== shownId) select(target.id);
  };
  const showPage = (index: number) => {
    const target = siblings?.[index];
    if (!target || !width) return;
    pagerRef.current?.scrollTo({ animated: !reduceMotion, x: index * width });
    if (target.id !== shownId) select(target.id);
  };

  const model = group.models[shownIndex];
  return (
    <MessageSelectionActionProvider action={selectionAction}>
      {/* Measures the region the layer covers from. */}
      <View
        className="absolute inset-0"
        onLayout={handleHostLayout}
        pointerEvents="none"
        ref={attachRoot}
      />
      {size ? (
        <View
          accessibilityViewIsModal
          className="absolute top-0 left-0"
          onAccessibilityEscape={close}
          style={size}
          testID="expanded-answer"
        >
          <Animated.View className="absolute inset-0 bg-scrim" style={scrimStyle} />
          {row && siblings ? (
            <BackgroundPressExclusion className="absolute inset-0">
              <Animated.View
                className="absolute top-0 left-0 overflow-hidden bg-card"
                style={frameStyle}
              >
                {/* Laid out at the final size, so growing clips the layer instead of re-laying it out. */}
                <Animated.View
                  onLayout={handleContentLayout}
                  style={[{ height, width }, contentStyle]}
                >
                  <View
                    className="flex-row items-center gap-2 px-4 pb-1"
                    style={{ paddingTop: insets.top + 4 }}
                  >
                    {model ? (
                      <ModelAvatar model={model.model} provider={model.provider} size={20} />
                    ) : null}
                    <Typography.Body
                      accessibilityRole="header"
                      emphasis="strong"
                      fit="compress"
                      numberOfLines={1}
                    >
                      {group.names[shownIndex]}
                    </Typography.Body>
                    <AnswerStatus status={siblings[shownIndex]?.status} />
                    <View className="ml-1 min-w-0 flex-1 items-start">
                      <AnswerDots
                        count={siblings.length}
                        index={shownIndex}
                        names={group.names}
                        onSelect={showPage}
                      />
                    </View>
                    <Button
                      accessibilityLabel={t('common.close')}
                      icon={<XIcon />}
                      onPress={close}
                      shape="pill"
                      size="sm"
                      testID="expanded-answer-close"
                      variant="ghost"
                    />
                  </View>
                  <GestureDetector gesture={pagerGesture}>
                    <ScrollView
                      accessibilityLabel={t('chat.branch.answers')}
                      className="flex-1"
                      contentOffset={contentOffset}
                      horizontal
                      keyboardShouldPersistTaps="handled"
                      onMomentumScrollEnd={handlePageEnd}
                      onScrollBeginDrag={() => {
                        isSwiping.current = true;
                      }}
                      pagingEnabled
                      ref={pagerRef}
                      showsHorizontalScrollIndicator={false}
                    >
                      {siblings.map((sibling, index) => (
                        <View key={sibling.id} style={{ width }}>
                          {/* Neighbours lay out after the layer has grown, so opening pays for one answer. */}
                          {index === shownIndex ||
                          (isSettled && Math.abs(index - shownIndex) <= 1) ? (
                            <AnswerPage
                              answer={sibling.id === row.id ? row : answers.get(sibling.id)}
                              onPullClose={close}
                            />
                          ) : null}
                        </View>
                      ))}
                    </ScrollView>
                  </GestureDetector>
                  <View
                    className="min-h-12 flex-row items-center gap-3 px-4 pt-1"
                    style={{ paddingBottom: Math.max(insets.bottom, 12) }}
                  >
                    {shown && shown.status !== 'pending' ? (
                      <ContextMenuExclusion className="w-full flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <AssistantMessageToolbar message={shown} />
                        <ContentStack size="contained">{renderUsage?.(shown)}</ContentStack>
                      </ContextMenuExclusion>
                    ) : null}
                  </View>
                </Animated.View>
              </Animated.View>
            </BackgroundPressExclusion>
          ) : null}
        </View>
      ) : null}
    </MessageSelectionActionProvider>
  );
}

/** One answer read in full, with its attachments and translation, in its own scroll. */
function AnswerPage({
  answer,
  onPullClose,
}: {
  answer: MessageListItem | undefined;
  onPullClose: () => void;
}) {
  const row = useChatMessageRow(answer?.id ?? '');
  const scrollRef = useRef<ScrollViewInstance>(null);
  const isAtEnd = useRef(true);
  const isRunning = answer?.status === 'pending';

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
        if (nativeEvent.contentOffset.y < -PULL_CLOSE_DISTANCE) onPullClose();
      }}
      ref={scrollRef}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
    >
      {answer ? (
        <AiFailureModelSwitchContext value={row.failureModelSwitch}>
          <ConversationMessageContent
            messageState={row.messageState}
            tools={row.tools}
            attachments={row.attachments}
          >
            <AssistantMessage message={answer}>
              <MessageTranslationContent message={answer} />
            </AssistantMessage>
          </ConversationMessageContent>
        </AiFailureModelSwitchContext>
      ) : (
        <View className="gap-2 py-1">
          <Skeleton className="h-4 w-full rounded-md" />
          <Skeleton className="h-4 w-11/12 rounded-md" />
          <Skeleton className="h-4 w-2/3 rounded-md" />
        </View>
      )}
    </ScrollView>
  );
}

const UNCLIPPED_MAX_HEIGHT = '100%' as const;
