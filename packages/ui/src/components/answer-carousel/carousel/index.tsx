import { type ReactNode, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  useWindowDimensions,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { ContentStack } from '../../../layout/content-stack';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { BackgroundPressExclusion } from '../../background-press';
import { AnswerCardSlot } from '../card';
import { measureFrame, type ExpandAnswerRequest } from '../frame';
import { AnswerDots } from '../indicator';

const CARD_GAP = 8;
/** How much of the next card shows beside the current one. */
const CARD_PEEK = 20;
/** A folded card's body height as a share of the window, so every card is one height. */
const FOLDED_BODY_SHARE = 0.36;

export type AnswerCarouselProps = {
  activeId: string;
  ids: readonly string[];
  accessibilityLabel: string;
  error?: ReactNode;
  onExpand?: ((request: ExpandAnswerRequest) => void) | null;
  /** Resolve only after the host accepts or rejects a branch change. */
  onSelect?: (id: string) => Promise<boolean>;
  pageLabel: (index: number) => string;
  renderCard: (id: string, index: number) => ReactNode;
  testID?: string;
};

/**
 * One question's answers as a row of equal cards: the shown one in full width and the next
 * peeking beside it. Swiping settles on an answer and shows it; the next question follows the
 * answer shown. A long answer folds to its opening; tapping any card opens that answer in full.
 */
export function Carousel({
  activeId,
  ids,
  accessibilityLabel,
  error,
  onExpand,
  onSelect,
  pageLabel,
  renderCard,
  testID,
}: AnswerCarouselProps) {
  const cardRefs = useRef(new Map<string, ViewInstance>());
  const measure = useCallback((id: string) => measureFrame(cardRefs.current.get(id)), []);
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useLiveReducedMotion();
  const [width, setWidth] = useState(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
  // Once horizontal scrolling wins, the drawer must not take over the same touch.
  const scrollGesture = useMemo(() => Gesture.Native().disallowInterruption(true), []);
  const placement = useRef<{ id: string; offset: number }>(undefined);
  const selection = useRef<{ id: string; result: Promise<boolean> }>(undefined);
  // The card moves on release; the answer itself follows once the transcript is read again.
  const [choice, setChoice] = useState<{ from: string; to: string }>();
  // Spent once the row shows it; kept, it would redirect the row's next return to `from`.
  if (choice && choice.to === activeId) setChoice(undefined);
  const shownId = choice?.from === activeId ? choice.to : activeId;
  const shownIndex = Math.max(0, ids.indexOf(shownId));

  const cardWidth = Math.max(0, width - CARD_PEEK - CARD_GAP);
  const interval = cardWidth + CARD_GAP;
  // The first card starts at the content edge, the last ends there, and the rest are centred.
  const maxOffset = Math.max(0, ids.length * interval - CARD_GAP - width);
  const offsets = useMemo(
    () =>
      Array.from({ length: ids.length }, (_, index) =>
        Math.min(maxOffset, Math.max(0, index * interval - (CARD_PEEK + CARD_GAP) / 2)),
      ),
    [interval, maxOffset, ids.length],
  );

  const place = useCallback(
    (index: number) =>
      scrollRef.current?.scrollTo({ animated: !reduceMotion, x: offsets[index] ?? 0 }),
    [offsets, reduceMotion],
  );
  const show = useCallback(
    (targetId: string, index: number): Promise<boolean> => {
      if (!onSelect) return Promise.resolve(false);
      if (selection.current?.id === targetId) return selection.current.result;
      if (targetId === activeId && !selection.current) return Promise.resolve(true);
      const from = activeId;
      placement.current = { id: targetId, offset: offsets[index] ?? 0 };
      setChoice({ from, to: targetId });
      const result: Promise<boolean> = onSelect(targetId).then((applied) => {
        if (selection.current?.result !== result) return false;
        selection.current = undefined;
        if (!applied) {
          placement.current = undefined;
          setChoice(undefined);
        }
        return applied;
      });
      selection.current = { id: targetId, result };
      return result;
    },
    [activeId, offsets, onSelect],
  );
  const showAtIndex = (index: number) => {
    const target = ids[index];
    if (target) void show(target, index);
  };
  const onPressCard = useCallback(
    (id: string, index: number) => {
      place(index);
      const selection = show(id, index);
      onExpand?.({ id, measure, selection });
    },
    [onExpand, measure, place, show],
  );
  const onCardRef = useCallback((id: string, card: ViewInstance | null) => {
    if (card) cardRefs.current.set(id, card);
    else cardRefs.current.delete(id);
  }, []);
  const shownOffset = offsets[shownIndex] ?? 0;
  // A remounted row starts at the first card, and an added answer lands at the end.
  useLayoutEffect(() => {
    if (
      width === 0 ||
      (placement.current?.id === shownId && placement.current.offset === shownOffset)
    )
      return;
    placement.current = { id: shownId, offset: shownOffset };
    scrollRef.current?.scrollTo({ animated: false, x: shownOffset });
  }, [shownId, shownOffset, width]);

  // Layout and programmatic scrolls also end; only the reader's own swipe chooses an answer.
  const isSwiping = useRef(false);
  const handleScrollEnd = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!isSwiping.current) return;
    isSwiping.current = false;
    const x = nativeEvent.contentOffset.x;
    let nearest = 0;
    offsets.forEach((offset, index) => {
      if (Math.abs(offset - x) < Math.abs(offsets[nearest]! - x)) nearest = index;
    });
    showAtIndex(nearest);
  };

  return (
    <BackgroundPressExclusion>
      <ContentStack
        gap="control"
        size="fullWidth"
        onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
      >
        {error}
        {width > 0 ? (
          <GestureDetector gesture={scrollGesture}>
            <ScrollView
              accessibilityLabel={accessibilityLabel}
              contentContainerClassName="gap-2"
              decelerationRate="fast"
              horizontal
              keyboardShouldPersistTaps="handled"
              onMomentumScrollEnd={handleScrollEnd}
              onScrollBeginDrag={() => {
                isSwiping.current = true;
              }}
              ref={scrollRef}
              showsHorizontalScrollIndicator={false}
              snapToOffsets={offsets}
              testID={testID}
            >
              {ids.map((siblingId, index) => (
                <AnswerCardSlot
                  key={siblingId}
                  siblingId={siblingId}
                  bodyHeight={Math.round(windowHeight * FOLDED_BODY_SHARE)}
                  index={index}
                  isShown={index === shownIndex}
                  onCardRef={onCardRef}
                  onPressCard={onPressCard}
                  width={cardWidth}
                >
                  {renderCard(siblingId, index)}
                </AnswerCardSlot>
              ))}
            </ScrollView>
          </GestureDetector>
        ) : null}
        <AnswerDots
          count={ids.length}
          index={shownIndex}
          pageLabel={pageLabel}
          onSelect={(index) => {
            place(index);
            showAtIndex(index);
          }}
        />
      </ContentStack>
    </BackgroundPressExclusion>
  );
}
