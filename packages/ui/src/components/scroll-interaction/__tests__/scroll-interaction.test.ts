import { createScrollInteraction } from '../scroll-interaction';

describe('scroll interaction ownership', () => {
  test('a touch that stops momentum stays blocked until the next touch', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginTouch();
    scroll.endMomentum();
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(true);
    scroll.beginTouch();
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('a completed drag cannot become a press from the same touch', () => {
    const scroll = createScrollInteraction();
    scroll.beginTouch();
    scroll.beginDrag();
    scroll.endDrag();
    expect(scroll.isRecognitionBlocked()).toBe(true);
    scroll.beginTouch();
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('ending momentum cannot clear a drag that has already taken over', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginDrag();
    scroll.endMomentum();
    scroll.beginTouch();
    expect(scroll.isActive()).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);
  });

  test('touching and lifting clears momentum even if native omits onMomentumScrollEnd', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginTouch(1);
    expect(scroll.isActive()).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.endTouch(0);
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.beginTouch(1);
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('cancelling a momentum-stopping touch clears stale momentum without unblocking that touch', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginTouch(1);
    scroll.cancelTouch();
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.beginTouch(1);
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('a drag taking over momentum clears momentum when the drag ends without velocity', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginTouch(1);
    scroll.cancelTouch(0);
    scroll.beginDrag();
    expect(scroll.isActive()).toBe(true);

    scroll.endDrag(false);
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.beginTouch(1);
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('a rapid re-fling while native momentum is still open preserves momentum protection without a second beginMomentum', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginTouch(1);
    scroll.cancelTouch(0);
    scroll.beginDrag();
    scroll.endDrag(true);

    expect(scroll.isActive()).toBe(true);
    expect(scroll.shouldBlockTouchDown(1)).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    // An interrupting touch is still blocked, and lifting recovers even if onMomentumScrollEnd is dropped.
    scroll.beginTouch(1);
    expect(scroll.shouldBlockTouchDown(1)).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);
    scroll.endTouch(0);
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.beginTouch(1);
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('a zero-velocity drag stop does not clear unclosed native momentum for a subsequent rapid re-fling', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();

    // Second drag stops with zero velocity while Android's postTouchRunnable is still alive.
    scroll.beginTouch(1);
    scroll.cancelTouch(0);
    scroll.beginDrag();
    scroll.endDrag(false);
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    // Third drag immediately re-flings before onMomentumScrollEnd arrives, so Android omits
    // onMomentumScrollBegin again; momentum protection must still engage.
    scroll.beginTouch(1);
    scroll.cancelTouch(0);
    scroll.beginDrag();
    scroll.endDrag(true);
    expect(scroll.isActive()).toBe(true);
    expect(scroll.shouldBlockTouchDown(1)).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.endMomentum();
    expect(scroll.isActive()).toBe(false);
    scroll.beginTouch(1);
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('a fresh single-pointer touch recovers from a drag whose end event was dropped', () => {
    const scroll = createScrollInteraction();
    scroll.beginTouch(1);
    scroll.cancelTouch(0);
    scroll.beginDrag();
    expect(scroll.isActive()).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);
    // Single-pointer touch-down recognizes a new gesture even before RN onTouchStart,
    // while an additional pointer during an active drag remains blocked.
    expect(scroll.shouldBlockTouchDown(1)).toBe(false);
    expect(scroll.shouldBlockTouchDown(2)).toBe(true);

    scroll.beginTouch(1);
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('multi-touch end and partial cancel do not prematurely clear interrupted momentum or active drag', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginTouch(1);
    scroll.beginTouch(2);
    scroll.cancelTouch(1);
    expect(scroll.isActive()).toBe(true);
    expect(scroll.shouldBlockTouchDown(1)).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.endTouch(1);
    expect(scroll.isActive()).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.endTouch(0);
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.beginTouch(1);
    expect(scroll.isRecognitionBlocked()).toBe(false);

    scroll.beginDrag();
    scroll.beginTouch(2);
    expect(scroll.isActive()).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);
  });

  test('a delayed touch end from an earlier gesture cannot clear fresh momentum', () => {
    const scroll = createScrollInteraction();
    scroll.beginTouch(1);
    scroll.beginDrag();
    scroll.endDrag();
    scroll.beginMomentum();
    scroll.endTouch(0);
    expect(scroll.isActive()).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);
  });
});
