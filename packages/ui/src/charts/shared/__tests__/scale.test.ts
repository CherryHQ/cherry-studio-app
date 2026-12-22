import { pickBarLabelIndices, pickMultiSeriesKeyPoints } from '../key-points';
import { lineSegments, measureAxis, sharedScale, type ChartSample } from '../scale';

test('zero is a sample, a missing observation breaks the line just for its series', () => {
  const samples = [
    [0, 1],
    [null, 2],
    [-2, 0],
    [4, 5],
  ].map((values, i) => ({
    key: String(i),
    label: String(i),
    values,
  }));
  const { ratio, ticks, hasNegative, hasPositive } = sharedScale(samples.flatMap((s) => s.values));
  expect(ticks).toEqual([5, 1.5, -2]);
  expect(hasNegative).toBe(true);
  expect(hasPositive).toBe(true);
  const xs = [5, 10, 15, 20];
  expect(lineSegments(samples, 0, xs, ratio).map((s) => s.map(({ x }) => x))).toEqual([
    [5],
    [15, 20],
  ]);
  expect(lineSegments(samples, 1, xs, ratio)).toHaveLength(1);
  expect(ratio(0)).toBeCloseTo(5 / 7);
});

test.each([
  [0, 0],
  [1e308, -1e308],
  [Number.MAX_VALUE, 0],
  [Number.MIN_VALUE, 0],
])('finite axis for %s through %s', (a, b) => {
  const { ratio, ticks } = sharedScale([a, b]);
  expect([...ticks, ratio(a), ratio(b)].every(Number.isFinite)).toBe(true);
});

test('rounds positive and negative sides by their own magnitude', () => {
  const { ticks, ratio } = sharedScale([100, 30, -10]);
  expect(ticks).toEqual([100, 45, -10]);
  expect(ratio(0)).toBeCloseTo(100 / 110);
});

test('constant series without zero baseline centers vertically at 0.5', () => {
  const { ratio } = sharedScale([42, 42, 42], { includeZero: false });
  expect(ratio(42)).toBe(0.5);
});

test('irregular timestamps use elapsed-time ratio (1 to 3) and thin labels cleanly', () => {
  const clock: ChartSample[] = [
    { key: '08:00', label: '08:00', at: 8 * 3600_000, values: [1] },
    { key: '09:00', label: '09:00', at: 9 * 3600_000, values: [2] },
    { key: '12:00', label: '12:00', at: 12 * 3600_000, values: [3] },
  ];
  const axis = measureAxis(clock, 320, 13);
  expect(axis.xs[2] - axis.xs[1]).toBeCloseTo(3 * (axis.xs[1] - axis.xs[0]));

  const points: ChartSample[] = Array.from({ length: 31 }, (_, i) => ({
    key: String(i),
    label: '10/' + (i + 1),
    at: i === 0 ? 0 : i + 5,
    values: [i],
  }));
  const narrow = measureAxis(points, 280, 18);
  const wide = measureAxis(points, 740, 13);
  expect(wide.ticks.length).toBeGreaterThan(narrow.ticks.length);
  expect(narrow.ticks[0].index).toBe(0);
  expect(narrow.ticks.at(-1)?.index).toBe(30);
  narrow.ticks.forEach(({ left, width, index }, i) => {
    expect(left + width / 2).toBeCloseTo(narrow.xs[index]);
    if (i > 0)
      expect(left).toBeGreaterThanOrEqual(narrow.ticks[i - 1].left + narrow.ticks[i - 1].width);
  });
  narrow.xs.forEach((x, i) => expect(narrow.nearest(x)).toBe(i));
});

test('single-point axis centers the observation', () => {
  const axis = measureAxis([{ key: 'only', label: 'Jun 1' }], 200, 13);
  expect(axis.xs).toEqual([100]);
  expect(axis.ticks).toHaveLength(1);
});

test('bar key-point picker avoids overlap and multi-series picker always picks the global peak', () => {
  const wide = pickBarLabelIndices(
    [
      { value: 10, text: '10' },
      { value: null, text: '' },
      { value: 30, text: '30' },
    ],
    60,
    13,
  );
  expect([...wide]).toEqual([0, 2]);

  const dense = pickBarLabelIndices(
    Array.from({ length: 20 }, (_, i) => ({
      value: i === 7 ? 95 : i,
      text: String(i === 7 ? 95 : i),
    })),
    15,
    13,
  );
  expect(dense.has(7)).toBe(true);
  expect(dense.size).toBeLessThan(10);

  // Café traffic: Weekday peaks at 51, Weekend peaks at 73 (series 1, index 3).
  const multi = pickMultiSeriesKeyPoints(
    [
      { values: [42, 12] },
      { values: [18, 35] },
      { values: [51, 58] },
      { values: [33, 73] },
      { values: [26, 62] },
      { values: [39, 44] },
    ],
    2,
    (v) => String(v),
    [10, 66, 122, 178, 234, 290],
    300,
    13,
  );
  expect(
    multi.some((item) => item.seriesIndex === 1 && item.index === 3 && item.value === 73),
  ).toBe(true);
});
