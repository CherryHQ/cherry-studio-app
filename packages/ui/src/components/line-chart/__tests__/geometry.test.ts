import { lineAxis, lineSegments, sharedScale, type LineSample } from '../geometry';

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
  const { ratio, ticks } = sharedScale(samples);
  expect(ticks).toEqual([5, 1.5, -2]);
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
  const points = [{ key: 'p', label: 'p', values: [a, b] }];
  const { ratio, ticks } = sharedScale(points);
  expect([...ticks, ratio(a), ratio(b)].every(Number.isFinite)).toBe(true);
});

test('irregular intervals and thinned labels still correspond to exact data positions', () => {
  const points: LineSample[] = Array.from({ length: 31 }, (_, i) => ({
    key: String(i),
    label: '10/' + (i + 1),
    at: i === 0 ? 0 : i + 5,
    values: [i],
  }));
  const narrow = lineAxis(points, 280, 18);
  const wide = lineAxis(points, 740, 13);
  expect(wide.ticks.length).toBeGreaterThan(narrow.ticks.length);
  expect(narrow.xs[1] - narrow.xs[0]).toBeCloseTo(6 * (narrow.xs[2] - narrow.xs[1]));
  expect(narrow.ticks[0].index).toBe(0);
  expect(narrow.ticks.at(-1)?.index).toBe(30);
  narrow.ticks.forEach(({ left, width, index }, i) => {
    expect(left + width / 2).toBeCloseTo(narrow.xs[index]);
    if (i > 0)
      expect(left).toBeGreaterThanOrEqual(narrow.ticks[i - 1].left + narrow.ticks[i - 1].width);
  });
  narrow.xs.forEach((x, i) => expect(narrow.nearest(x)).toBe(i));
});
