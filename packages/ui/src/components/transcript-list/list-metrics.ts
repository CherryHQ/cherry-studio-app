import type { TranscriptItem } from './types';

export const MESSAGE_LIST_TOP_PADDING = 12;
export const MESSAGE_ROW_HORIZONTAL_PADDING = 16;
export const MESSAGE_ROW_VERTICAL_PADDING = {
  assistant: 12,
  system: 0,
  user: 8,
} as const satisfies Record<TranscriptItem['role'], number>;

export const SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD = 32;
const READING_DOCK_REVEAL_DISTANCE = 24;

/** A single native drag, including its momentum. Keep the turning point through small jitters. */
export type ReadingDockDrag = { offset: number; travel: number; contentHeight: number };

export function trackReadingDockDrag(
  drag: ReadingDockDrag,
  offset: number,
  contentHeight: number,
  viewportHeight: number,
  hasNewerMessages: boolean,
): boolean | undefined {
  const limit = Math.max(0, contentHeight - viewportHeight);
  const next = Math.min(limit, Math.max(0, offset));
  const delta = next - drag.offset;
  drag.offset = next;
  const growth = contentHeight - drag.contentHeight;
  drag.contentHeight = contentHeight;
  // A prepend can advance the offset on its own. A growing reply cannot cause travel
  // towards earlier rows, so don't lose a real drag when it streams during the gesture.
  if (viewportHeight <= 0 || growth < 0 || (growth > 0 && delta > 0)) {
    drag.travel = 0;
    return;
  }
  const previous = drag.travel;
  drag.travel = (previous * delta < 0 ? 0 : previous) + delta;
  if (
    previous > -SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD &&
    drag.travel <= -SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD &&
    (hasNewerMessages || limit - next >= SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD)
  )
    return true;
  if (previous < READING_DOCK_REVEAL_DISTANCE && drag.travel >= READING_DOCK_REVEAL_DISTANCE)
    return false;
  if (!hasNewerMessages && delta > 0 && isMessageListAtBottom(next, contentHeight, viewportHeight))
    return false;
}

/** Content height includes the current keyboard inset. */
export function isMessageListAtBottom(
  scrollOffset: number,
  contentHeight: number,
  viewportHeight: number,
): boolean {
  'worklet';
  return Math.max(0, contentHeight - viewportHeight) - scrollOffset <= 1;
}

/** Pulling past the first row cannot reveal more content below it. */
export function getScrollButtonDistance(
  scrollOffset: number,
  contentHeight: number,
  viewportHeight: number,
): number {
  'worklet';
  return Math.max(0, contentHeight - viewportHeight - Math.max(0, scrollOffset));
}

/** A height update can lead the matching scroll offset by a point while the tail grows. */
export function isScrollToBottomButtonHidden(distance: number, wasHidden: boolean): boolean {
  'worklet';
  return distance <= SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD + (wasHidden ? 1 : 0);
}

/** Normalized reading progress in [0, 1], reserving the bottom anchor for the live edge. */
export function getMessageListScrollProgress(
  scrollOffset: number,
  contentHeight: number,
  viewportHeight: number,
  hasNewerMessages = false,
): number {
  'worklet';
  const maxScroll = contentHeight - viewportHeight;
  if (maxScroll <= 1) {
    return hasNewerMessages ? 0.5 : 1;
  }
  const clamped = Math.min(1, Math.max(0, scrollOffset / maxScroll));
  return hasNewerMessages ? clamped * 0.82 : clamped;
}

// Distance past the bottom inset within which the growing end counts as on screen.
// Revealing early hides the catch-up render; hiding later avoids flapping at the edge.
const LIVE_TAIL_REVEAL_MARGIN = 160;
const LIVE_TAIL_HIDE_MARGIN = 320;

/** Whether the list's growing end is on screen or close enough to reveal. */
export function isMessageListLiveTailInView(
  scrollOffset: number,
  contentHeight: number,
  viewportHeight: number,
  bottomInset: number,
  wasInView: boolean,
): boolean {
  'worklet';
  const distanceFromEnd = contentHeight - viewportHeight - scrollOffset;
  const margin = wasInView ? LIVE_TAIL_HIDE_MARGIN : LIVE_TAIL_REVEAL_MARGIN;
  return distanceFromEnd <= bottomInset + margin;
}
