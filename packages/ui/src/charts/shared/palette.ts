export const barColors = {
  1: 'bg-chart-1',
  2: 'bg-chart-2',
  3: 'bg-chart-3',
  4: 'bg-chart-4',
  5: 'bg-chart-5',
} as const;

export type ChartSeries = keyof typeof barColors;

const series = Object.values(barColors);
export const seriesColorAt = (index: number) => series[index % series.length];

export const CHART_SERIES_TOKENS = ['chart-4', 'chart-3', 'tag-amber-foreground'] as const;
export const CHART_SERIES_BG_CLASSES = ['bg-chart-4', 'bg-chart-3', 'bg-warning'] as const;
export const CHART_LINE_PATTERNS = [undefined, '7 4', '2 4'] as const;

export const CHART_RING_TOKENS = [
  'chart-4',
  'chart-3',
  'tag-amber-foreground',
  'chart-1',
  'chart-2',
  'chart-5',
] as const;

export const CHART_RING_BG_CLASSES = [
  'bg-chart-4',
  'bg-chart-3',
  'bg-warning',
  'bg-chart-1',
  'bg-chart-2',
  'bg-chart-5',
] as const;

export type ChartRingToken = (typeof CHART_RING_TOKENS)[number];

/** Assign a stable palette index for a key so category identity holds across reorders. */
export function stableTokenAt(key: string, fallbackIndex: number, size: number): number {
  if (size <= 0) return 0;
  if (!key) return ((fallbackIndex % size) + size) % size;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash % size;
}
