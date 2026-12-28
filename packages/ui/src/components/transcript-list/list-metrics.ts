import type { TranscriptItem } from './types';

export const MESSAGE_LIST_TOP_PADDING = 12;
export const MESSAGE_ROW_HORIZONTAL_PADDING = 16;
export const MESSAGE_ROW_VERTICAL_PADDING = {
  assistant: 12,
  system: 0,
  user: 8,
} as const satisfies Record<TranscriptItem['role'], number>;

export const SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD = 32;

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
