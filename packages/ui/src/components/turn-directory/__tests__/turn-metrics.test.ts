import {
  resolveTurnDirectoryTickCount,
  getFisheyeTickMetrics,
  MAX_TRIGGER_TICKS,
} from '../turn-metrics';
describe('getFisheyeTickMetrics', () => {
  test('peaks at focused tick, tapers smoothly across neighbors, and clamps progress', () => {
    const atBottom = Array.from({ length: 7 }, (_, i) => getFisheyeTickMetrics(1, i, 7));
    expect(atBottom[6].width).toBeCloseTo(13);
    expect(atBottom[5].width).toBeGreaterThan(atBottom[4].width);
    expect(atBottom[5].opacity).toBeGreaterThan(atBottom[0].opacity);
    expect(atBottom[6].scaleY).toBe(1);
    expect(atBottom[0].width).toBeCloseTo(5.5);

    const atMid = Array.from({ length: 7 }, (_, i) => getFisheyeTickMetrics(0.5, i, 7));
    expect(atMid[3].width).toBeCloseTo(13);
    expect(atMid[2].width).toBeCloseTo(atMid[4].width);
    expect(atMid[0].width).toBeCloseTo(5.5);

    expect(getFisheyeTickMetrics(-0.5, 0, 7).width).toBeCloseTo(13);
    expect(getFisheyeTickMetrics(1.5, 6, 7).width).toBeCloseTo(13);
  });
});

describe('resolveTurnDirectoryTickCount', () => {
  test.each([
    [undefined, MAX_TRIGGER_TICKS],
    [Number.NaN, MAX_TRIGGER_TICKS],
    [Number.POSITIVE_INFINITY, MAX_TRIGGER_TICKS],
    [-1, 2],
    [0, 2],
    [1, 2],
    [2, 2],
    [4.9, 4],
    [7, 7],
    [10, 7],
  ])('resolves %s turns to %s ticks', (turnCount, expected) => {
    expect(resolveTurnDirectoryTickCount(turnCount)).toBe(expected);
  });
});
