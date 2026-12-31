import {
  getMessageListScrollProgress,
  getScrollButtonDistance,
  isMessageListLiveTailInView,
  isScrollToBottomButtonHidden,
  SCROLL_TO_BOTTOM_VISIBILITY_THRESHOLD,
  trackReadingDockDrag,
} from '../list-metrics';

describe('trackReadingDockDrag', () => {
  test('folds once after 32pt of history and reveals on 24pt of reverse travel', () => {
    const drag = { contentHeight: 1400, offset: 900, travel: 0 };
    const move = (y: number) => trackReadingDockDrag(drag, y, 1400, 500, false);
    expect(move(869)).toBeUndefined();
    expect(move(868)).toBe(true);
    expect(move(810)).toBeUndefined();
    expect(move(833)).toBeUndefined();
    expect(move(834)).toBe(false);
    expect(move(852)).toBeUndefined();
  });

  test('discards bounce and history corrections while retaining travel during a streamed reply', () => {
    const drag = { contentHeight: 1400, offset: 0, travel: 0 };
    expect(trackReadingDockDrag(drag, -70, 1400, 500, false)).toBeUndefined();
    expect(trackReadingDockDrag(drag, 0, 1400, 500, false)).toBeUndefined();
    expect(trackReadingDockDrag(drag, 200, 1600, 500, false)).toBeUndefined();
    expect(trackReadingDockDrag(drag, 180, 1600, 500, false)).toBeUndefined();
    expect(trackReadingDockDrag(drag, 168, 1620, 500, false)).toBe(true);
    expect(trackReadingDockDrag(drag, 118, 1570, 500, false)).toBeUndefined();
  });

  test('reveals at the live edge even on short travel, but not at a window boundary', () => {
    const drag = { contentHeight: 1400, offset: 894, travel: 0 };
    expect(trackReadingDockDrag({ ...drag }, 910, 1400, 500, true)).toBeUndefined();
    expect(trackReadingDockDrag(drag, 910, 1400, 500, false)).toBe(false);
    expect(trackReadingDockDrag(drag, 900, 1400, 500, false)).toBeUndefined();
  });
});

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
