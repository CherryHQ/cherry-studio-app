export type ChartSample = {
  key: string;
  label: string;
  tick?: string;
  /** Elapsed time in ms when the caller has real dates/times. Otherwise uses ordinal spacing. */
  at?: number;
  values: readonly (number | null)[];
};

export type ChartScaleResult = {
  low: number;
  high: number;
  ticks: [number, number, number];
  ratio: (value: number) => number;
  hasNegative: boolean;
  hasPositive: boolean;
};

export function sharedScale(
  values: readonly (number | null)[],
  options?: { includeZero?: boolean; range?: readonly [number, number] },
): ChartScaleResult {
  const finite = values.filter((n): n is number => n !== null && Number.isFinite(n));
  if (options?.range) {
    const [rangeMin, rangeMax] = options.range;
    if (Number.isFinite(rangeMin) && Number.isFinite(rangeMax) && rangeMax > rangeMin) {
      const ratio = (n: number) => (rangeMax - n) / (rangeMax - rangeMin);
      return {
        low: rangeMin,
        high: rangeMax,
        ticks: [rangeMax, (rangeMin + rangeMax) / 2, rangeMin],
        ratio,
        hasNegative: rangeMin < 0,
        hasPositive: rangeMax > 0,
      };
    }
  }
  if (finite.length === 0) {
    return {
      low: 0,
      high: 1,
      ticks: [1, 0.5, 0],
      ratio: () => 1,
      hasNegative: false,
      hasPositive: false,
    };
  }
  const rawMin = Math.min(...finite);
  const rawMax = Math.max(...finite);
  const includeZero = options?.includeZero !== false;

  if (!includeZero) {
    if (rawMin === rawMax) {
      return {
        low: rawMin,
        high: rawMax,
        ticks: [rawMax, rawMax, rawMin],
        ratio: () => 0.5,
        hasNegative: rawMin < 0,
        hasPositive: rawMax > 0,
      };
    }
    const scale = Math.max(Math.abs(rawMin), Math.abs(rawMax)) || 1;
    const minNorm = rawMin / scale;
    const maxNorm = rawMax / scale;
    const spanNorm = maxNorm - minNorm || 1;
    return {
      low: rawMin,
      high: rawMax,
      ticks: [rawMax, ((minNorm + maxNorm) / 2) * scale || 0, rawMin],
      ratio: (n: number) => (maxNorm - n / scale) / spanNorm,
      hasNegative: rawMin < 0,
      hasPositive: rawMax > 0,
    };
  }

  const min = Math.min(0, rawMin);
  const max = Math.max(0, rawMax);
  // Round each side by its own order of magnitude so a small negative bar is not squashed
  // against a much larger positive maximum, while keeping extreme finite values safe.
  const scale = Math.max(-min, max) || 1;
  const roundMagnitude = (n: number) => {
    if (n === 0) return 0;
    const step = 10 ** Math.floor(Math.log10(n)) || n;
    const rounded = Math.ceil(n / step) * step;
    return Number.isFinite(rounded) ? rounded : n;
  };
  const lowNorm = -roundMagnitude(-min) / scale;
  const highNorm = !min && !max ? 1 : roundMagnitude(max) / scale;
  const ratio = (n: number) => (highNorm - n / scale) / (highNorm - lowNorm);
  const ticks: [number, number, number] = [
    highNorm * scale || 0,
    ((lowNorm + highNorm) / 2) * scale || 0,
    lowNorm * scale || 0,
  ];
  return {
    low: ticks[2],
    high: ticks[0],
    ticks,
    ratio,
    hasNegative: min < 0,
    hasPositive: max > 0,
  };
}

export function estimateTextWidth(text: string, em: number): number {
  return Array.from(text).reduce(
    (size, char) => size + em * (char.charCodeAt(0) > 255 ? 1.05 : 0.65),
    0,
  );
}

export function measureAxis(
  points: readonly Pick<ChartSample, 'key' | 'label' | 'tick' | 'at'>[],
  width: number,
  em: number,
) {
  if (points.length === 0) {
    return {
      xs: [] as number[],
      ticks: [] as { index: number; left: number; width: number }[],
      nearest: () => 0,
    };
  }
  if (points.length === 1) {
    const labelWidth = Math.min(
      width,
      Math.max(em * 2, estimateTextWidth(points[0].tick ?? points[0].label, em) + 4),
    );
    const center = width / 2;
    return {
      xs: [center],
      ticks: [{ index: 0, left: Math.max(0, center - labelWidth / 2), width: labelWidth }],
      nearest: () => 0,
    };
  }
  const first = points[0].at;
  const last = points.at(-1)?.at;
  const monotonicTime =
    first !== undefined &&
    last !== undefined &&
    last > first &&
    points.every((point, index) => {
      if (point.at === undefined || !Number.isFinite(point.at)) return false;
      if (index === 0) return true;
      return point.at > (points[index - 1].at ?? Infinity);
    });

  const sizes = points.map(({ tick, label }) =>
    Math.min(width / 2, Math.max(em * 2, estimateTextWidth(tick ?? label, em) + 4)),
  );
  const start = sizes[0] / 2;
  const end = width - sizes[sizes.length - 1] / 2;
  const xs = points.map(({ at }, i) => {
    const ratio =
      monotonicTime && at !== undefined ? (at - first) / (last - first) : i / (points.length - 1);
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
  points: readonly ChartSample[],
  index: number,
  xs: readonly number[],
  y: (value: number) => number,
) {
  const paths: { x: number; y: number; key: string; value: number; index: number }[][] = [];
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
    path.push({ x: xs[i], y: y(value), key: point.key, value, index: i });
  }
  return paths;
}
