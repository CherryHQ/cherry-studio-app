export type LineSample = {
  key: string;
  label: string;
  tick?: string;
  /** Elapsed time when the caller has real dates. Otherwise use ordinal spacing. */
  at?: number;
  values: readonly (number | null)[];
};

export function sharedScale(points: readonly LineSample[]) {
  const values = points.flatMap(({ values }) =>
    values.filter((n): n is number => n !== null && Number.isFinite(n)),
  );
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  // Divide before subtracting to keep opposite finite extremes representable.
  const scale = Math.max(-min, max) || 1;
  const step = 10 ** Math.floor(Math.log10(scale)) || scale;
  const round = (n: number) => {
    const rounded = Math.ceil(n / step) * step;
    return Number.isFinite(rounded) ? rounded : n;
  };
  const low = -round(-min) / scale;
  const high = !min && !max ? 1 : round(max) / scale;
  const ratio = (n: number) => (high - n / scale) / (high - low);
  const ticks = [high, (low + high) / 2, low].map((n) => n * scale || 0);
  return { ratio, ticks };
}

export function lineAxis(points: readonly LineSample[], width: number, em: number) {
  const first = points[0].at;
  const last = points.at(-1)?.at;
  const spansTime = first !== undefined && last !== undefined && last > first;
  const sizes = points.map(({ tick, label }) =>
    Math.min(
      width / 2,
      Math.max(
        em * 2,
        Array.from(tick ?? label).reduce(
          (size, c) => size + em * (c.charCodeAt(0) > 255 ? 1.05 : 0.65),
          0,
        ) + 4,
      ),
    ),
  );
  const start = sizes[0] / 2;
  const end = width - sizes[sizes.length - 1] / 2;
  const xs = points.map(({ at }, i) => {
    const ratio =
      spansTime && at !== undefined ? (at - first) / (last - first) : i / (points.length - 1);
    return start + (end - start) * ratio;
  });
  // Reserve both ends, then admit ticks only at their actual observation positions.
  let right = -Infinity;
  const ticks = xs.flatMap((x, index) => {
    const left = x - sizes[index] / 2;
    const edge = x + sizes[index] / 2;
    if (
      index !== 0 &&
      index !== points.length - 1 &&
      (left < right + 4 || edge + 4 > width - sizes[sizes.length - 1])
    )
      return [];
    right = edge;
    return [{ index, left, width: sizes[index] }];
  });
  const nearest = (x: number) =>
    xs.reduce(
      (closest, position, i) => (Math.abs(position - x) < Math.abs(xs[closest] - x) ? i : closest),
      0,
    );
  return { xs, ticks, nearest };
}

export function lineSegments(
  points: readonly LineSample[],
  index: number,
  xs: readonly number[],
  y: (value: number) => number,
) {
  const paths: { x: number; y: number; key: string }[][] = [];
  let path: (typeof paths)[number] | undefined;
  for (const [i, point] of points.entries()) {
    const value = point.values[index];
    if (value == null || !Number.isFinite(value)) {
      path = undefined;
      continue;
    }
    if (!path) {
      path = [];
      paths.push(path);
    }
    path.push({ x: xs[i], y: y(value), key: point.key });
  }
  return paths;
}
