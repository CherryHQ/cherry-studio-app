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
