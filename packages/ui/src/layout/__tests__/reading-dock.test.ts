import {
  readingButtonSize,
  readingDrop,
  readingInset,
  readingLens,
  readingSurfaceScaleY,
  readingTabExit,
} from '../reading-dock';

describe('reading dock geometry', () => {
  it.each([56, 64, 76])(
    'moves a %ipt tab pill to a round button without stretching its icon',
    (width) => {
      const start = readingLens(0, width, 44);
      expect(start.scaleX * readingButtonSize).toBeCloseTo(width);
      expect(start.scaleY * readingButtonSize).toBeCloseTo(44);
      expect(start).toMatchObject({ travel: 0, lift: 0, magnification: 1, restingOpacity: 1 });
      expect(readingLens(1, width, 44)).toMatchObject({
        travel: 1,
        lift: -1,
        scaleX: 1,
        scaleY: 1,
        magnification: 1,
        restingOpacity: 0,
      });
    },
  );

  it('reserves space before descending and leaves a 10pt gap in the shared row', () => {
    expect(readingInset(0)).toBe(0);
    expect(readingInset(0.28)).toBeGreaterThan(0);
    expect(readingDrop(0.28)).toBe(0);
    expect(readingTabExit(0.2, 1)).toBeGreaterThan(readingTabExit(0.2, 4));
    expect(readingTabExit(0.4, 4)).toBe(1);
    expect(readingInset(1) - readingButtonSize).toBe(10);
    expect(readingDrop(1)).toBe(1);
    expect(readingSurfaceScaleY(1, 50)).toBe(1);
  });
});
