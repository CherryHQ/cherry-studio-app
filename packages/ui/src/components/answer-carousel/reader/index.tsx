import XIcon from '@cherrystudio/app-icons/icons/x';
import { BackgroundPressExclusion } from '@ui/components/background-press';
import { Button } from '@ui/components/button';
import { ContextMenuExclusion } from '@ui/components/menu/context-menu/context-menu-exclusion';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import { useFullScreenLayerProgress, useFullScreenLayer } from '@ui/layout/full-screen-layer';
import { useLiveReducedMotion } from '@ui/motion-preferences';
import { duration, easing, spring } from '@ui/motion/tokens';
import { useAfterNextFrame } from '@ui/utils/use-next-frame';
import {
  type Ref,
  type ReactNode,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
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
  ReduceMotion,
  useAnimatedReaction,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { measureFrame, type AnswerFrame, type ExpandAnswerRequest } from '../frame';
import { AnswerDots, AnswerStatus, type AnswerState } from '../indicator';
import { ReaderCloseContext } from '../page';
import { useReaderClip } from '../use-reader-clip';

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

export type AnswerReaderHandle = { close: () => void };
export type AnswerReaderProps = {
  ref?: Ref<AnswerReaderHandle>;
  request: ExpandAnswerRequest;
  shownId: string;
  ids: readonly string[];
  onSelect: (id: string) => void;
  onClosed: () => void;
  avatar?: ReactNode;
  title?: string;
  status?: AnswerState;
  pendingLabel: string;
  pageLabel: (index: number) => string;
  accessibilityLabel: string;
  closeLabel: string;
  renderPage: (id: string) => ReactNode;
  actions?: ReactNode;
  usage?: ReactNode;
  testID?: string;
};

/**
 * The opened answer, grown from its card to cover the screen. Its model and place among the
 * answers stay at the top and its actions at the bottom; swiping across moves to another answer,
 * which then becomes the one the next message continues. Closing shrinks it back onto the card
 * now shown.
 */
export function AnswerReader({
  ref,
  request,
  shownId,
  ids,
  onSelect,
  onClosed,
  avatar,
  title,
  status,
  pendingLabel,
  pageLabel,
  accessibilityLabel,
  closeLabel,
  renderPage,
  actions,
  usage,
  testID,
}: AnswerReaderProps) {
  const insets = useSafeAreaInsets();
  const reduceMotion = useLiveReducedMotion();
  const shownIndex = Math.max(0, ids.indexOf(shownId));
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

  useImperativeHandle(ref, () => ({ close }), [close]);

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

  const { frameStyle, contentStyle, scrimStyle } = useReaderClip(origin, progress, width, height);
  // Once a horizontal swipe wins, the drawer must not take over the same touch.
  const pagerGesture = useMemo(() => Gesture.Native().disallowInterruption(true), []);

  // Layout and programmatic scrolls also end; only the reader's own swipe changes the answer.
  const isSwiping = useRef(false);
  const handlePageEnd = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!isSwiping.current || !width) return;
    isSwiping.current = false;
    const target = ids[Math.round(nativeEvent.contentOffset.x / width)];
    if (target && target !== shownId) onSelect(target);
  };
  const showPage = (index: number) => {
    const target = ids[index];
    if (!target || !width) return;
    pagerRef.current?.scrollTo({ animated: !reduceMotion, x: index * width });
    if (target !== shownId) onSelect(target);
  };

  return (
    <>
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
          testID={testID}
        >
          <Animated.View className="absolute inset-0 bg-scrim" style={scrimStyle} />
          {ids.length > 0 ? (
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
                    {avatar}
                    <Typography.Body
                      accessibilityRole="header"
                      emphasis="strong"
                      fit="compress"
                      numberOfLines={1}
                    >
                      {title}
                    </Typography.Body>
                    <AnswerStatus status={status} pendingLabel={pendingLabel} />
                    <View className="ml-1 min-w-0 flex-1 items-start">
                      <AnswerDots
                        count={ids.length}
                        index={shownIndex}
                        pageLabel={pageLabel}
                        onSelect={showPage}
                      />
                    </View>
                    <Button
                      accessibilityLabel={closeLabel}
                      icon={<XIcon />}
                      onPress={close}
                      shape="pill"
                      size="sm"
                      testID={testID ? `${testID}-close` : undefined}
                      variant="ghost"
                    />
                  </View>
                  <ReaderCloseContext value={close}>
                    <GestureDetector gesture={pagerGesture}>
                      <ScrollView
                        accessibilityLabel={accessibilityLabel}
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
                        {ids.map((id, index) => (
                          <View key={id} style={{ width }}>
                            {/* Neighbours lay out after the layer has grown, so opening pays for one answer. */}
                            {index === shownIndex ||
                            (isSettled && Math.abs(index - shownIndex) <= 1)
                              ? renderPage(id)
                              : null}
                          </View>
                        ))}
                      </ScrollView>
                    </GestureDetector>
                  </ReaderCloseContext>
                  <View
                    className="min-h-12 flex-row items-center gap-3 px-4 pt-1"
                    style={{ paddingBottom: Math.max(insets.bottom, 12) }}
                  >
                    {actions || usage ? (
                      <ContextMenuExclusion className="min-h-7 w-full flex-row items-center gap-2">
                        {actions}
                        <ContentStack align="end" size="remaining">
                          {usage}
                        </ContentStack>
                      </ContextMenuExclusion>
                    ) : null}
                  </View>
                </Animated.View>
              </Animated.View>
            </BackgroundPressExclusion>
          ) : null}
        </View>
      ) : null}
    </>
  );
}
