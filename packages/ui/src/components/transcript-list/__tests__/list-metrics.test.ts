import {
  getMessageListScrollProgress,
  getScrollButtonDistance,
  isMessageListLiveTailInView,
  isScrollToBottomButtonHidden,
  SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD,
} from '../list-metrics';

describe('isMessageListLiveTailInView', () => {
  const viewport = 800;
  const bottomInset = 100;
  const content = 5000;
  const offsetAtEnd = content - viewport;

  test('treats the end as visible at the bottom and hidden far above it', () => {
    expect(isMessageListLiveTailInView(offsetAtEnd, content, viewport, bottomInset, false)).toBe(
      true,
    );
    expect(isMessageListLiveTailInView(0, content, viewport, bottomInset, true)).toBe(false);
  });

  // Growth while the end sits at the edge must not flip visibility back and
  // forth: revealing needs a closer end than staying visible does.
  test('reveals earlier than it hides', () => {
    const between = offsetAtEnd - bottomInset - 240;

    expect(isMessageListLiveTailInView(between, content, viewport, bottomInset, false)).toBe(false);
    expect(isMessageListLiveTailInView(between, content, viewport, bottomInset, true)).toBe(true);
  });
});

describe('isScrollToBottomButtonHidden', () => {
  test('does not count elastic overscroll as readable content above the first row', () => {
    for (const offset of [0, -1, -64]) {
      expect(getScrollButtonDistance(offset, 380, 400)).toBe(0);
      expect(getScrollButtonDistance(offset, 432, 400)).toBe(32);
      expect(getScrollButtonDistance(offset, 433, 400)).toBe(33);
    }
  });

  test('hides the button within the threshold of the live edge and reveals it beyond that', () => {
    const viewport = 800;
    const content = 2000;
    const atEnd = content - viewport;

    const hidden = (distance: number, wasHidden: boolean) =>
      isScrollToBottomButtonHidden(
        getScrollButtonDistance(atEnd - distance, content, viewport),
        wasHidden,
      );
    const edge = SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD;
    expect(hidden(0, false)).toBe(true);
    expect(hidden(edge, false)).toBe(true);
    expect(hidden(edge + 1, false)).toBe(false);
    expect(hidden(edge + 1, true)).toBe(true);
    expect(hidden(edge + 2, true)).toBe(false);
  });
});

describe('getMessageListScrollProgress', () => {
  test('maps scroll offset to [0, 1] and reserves room when newer messages exist', () => {
    expect(getMessageListScrollProgress(0, 600, 800, false)).toBe(1);
    expect(getMessageListScrollProgress(0, 600, 800, true)).toBe(0.5);

    expect(getMessageListScrollProgress(0, 2000, 800)).toBe(0);
    expect(getMessageListScrollProgress(-40, 2000, 800)).toBe(0);
    expect(getMessageListScrollProgress(600, 2000, 800)).toBe(0.5);
    expect(getMessageListScrollProgress(1200, 2000, 800)).toBe(1);
    expect(getMessageListScrollProgress(1400, 2000, 800)).toBe(1);

    expect(getMessageListScrollProgress(1200, 2000, 800, true)).toBeCloseTo(0.82);
  });
});
