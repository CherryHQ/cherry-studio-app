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

  test('a drag taking over momentum clears momentum when the drag ends without onMomentumScrollEnd', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginTouch(1);
    scroll.cancelTouch();
    scroll.beginDrag();
    expect(scroll.isActive()).toBe(true);

    scroll.endDrag();
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.beginTouch(1);
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('a fresh single-pointer touch recovers from a drag whose end event was dropped', () => {
    const scroll = createScrollInteraction();
    scroll.beginTouch(1);
    scroll.cancelTouch();
    scroll.beginDrag();
    expect(scroll.isActive()).toBe(true);
    expect(scroll.isRecognitionBlocked()).toBe(true);

    scroll.beginTouch(1);
    expect(scroll.isActive()).toBe(false);
    expect(scroll.isRecognitionBlocked()).toBe(false);
  });

  test('multi-touch events do not prematurely clear interrupted momentum or active drag', () => {
    const scroll = createScrollInteraction();
    scroll.beginMomentum();
    scroll.beginTouch(1);
    scroll.beginTouch(2);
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
