import type { ReactNode } from 'react';

import { AreaChart } from '../../../../charts/area-chart';
import { BarChart } from '../../../../charts/bar-chart';
import { DonutChart, type DonutChartProps } from '../../../../charts/donut-chart';
import { LineChart } from '../../../../charts/line-chart';
import { RankingBarChart } from '../../../../charts/ranking-bar-chart';
import type { ChartSample } from '../../../../charts/shared/scale';
import { SparklineChart } from '../../../../charts/sparkline-chart';
import { ContentStack } from '../../../../layout/content-stack';
import { ValueRow } from '../../../section/value-row';
import { Typography } from '../../../typography';
import { Disclosure } from '../layout';

type ChartProps = {
  title: string;
  mode?: 'line' | 'area' | 'compact' | 'bar' | 'ranking' | 'grouped' | 'stacked';
  axis?: 'category' | 'time';
  selectedKey?: string;
  points: readonly ChartSample[];
  series: readonly string[];
  formatValue: (amount: number | null) => string;
  formatTick: (amount: number) => string;
  dataLabel: string;
  action?: ReactNode;
};

function canPlot({ mode = 'line', points, series, axis, selectedKey }: ChartProps) {
  if (points.length < 2) return false;
  if (selectedKey !== undefined && !points.some(({ key }) => key === selectedKey)) return false;
  if (mode === 'bar' && (series.length > 1 || axis === 'time')) return false;
  if (
    axis === 'time' &&
    points.some(({ at }, i) => at === undefined || (i > 0 && at <= (points[i - 1].at ?? Infinity)))
  )
    return false;
  if (mode === 'line' && !series.length)
    return points.every(({ values }) => Number.isFinite(values[0]));
  if (mode === 'bar' || mode === 'ranking' || mode === 'grouped') {
    return points.some(({ values }) => values.some((value) => value !== null));
  }
  if (mode !== 'stacked') return true;
  // A live edit can make the parts cease to form a meaningful total.
  return (
    points.some(({ values }) => !values.includes(null)) &&
    points.every(
      ({ values }) =>
        values.every((v) => v === null || v >= 0) &&
        Number.isFinite(values.reduce<number>((sum, v) => sum + (v ?? 0), 0)),
    )
  );
}

function Plot({ mode = 'line', title, points, series, formatTick, formatValue }: ChartProps) {
  const common = { accessibilityLabel: title, formatValue, formatTick };
  switch (mode) {
    case 'line':
      return <LineChart {...common} points={points} series={series.length ? series : ['']} />;
    case 'compact':
      return (
        <SparklineChart
          accessibilityLabel={title}
          label={series[0]}
          values={points.map(({ values }) => values[0])}
          formatValue={formatValue}
        />
      );
    case 'grouped':
    case 'stacked':
      return <BarChart {...common} points={points} series={series} mode={mode} />;
    case 'ranking':
      return (
        <RankingBarChart
          accessibilityLabel={title}
          formatValue={formatValue}
          signed
          items={points.map(({ key, label, values }) => ({ key, label, value: values[0] }))}
        />
      );
    case 'area':
      return (
        <AreaChart
          {...common}
          points={points.map(({ values, ...point }) => ({ ...point, value: values[0] }))}
        />
      );
    case 'bar':
      return (
        <BarChart
          {...common}
          points={points.map(({ key, label, values }) => ({ key, label, value: values[0] }))}
        />
      );
  }
}

export function Chart(props: ChartProps) {
  const { title, series, points, formatValue, dataLabel, action } = props;
  const drawable = canPlot(props);
  // Ranked bars already print every reading. Other plots may omit labels at
  // narrow widths, so keep every observation available in the disclosure.
  const details =
    drawable && props.mode === 'ranking'
      ? null
      : points.map(({ key, label, values }) => (
          <ValueRow
            key={key}
            label={label}
            variant="detail"
            value={values
              .map((value, i) => [series[i], formatValue(value)].filter(Boolean).join(' '))
              .join(' · ')}
          />
        ));
  return (
    <ContentStack gap="compact">
      <Typography.Body emphasis={drawable ? 'strong' : 'medium'}>{title}</Typography.Body>
      {drawable ? <Plot {...props} /> : details}
      {drawable ? action : null}
      {drawable && details ? <Disclosure title={dataLabel}>{details}</Disclosure> : null}
    </ContentStack>
  );
}

export function Breakdown({
  title,
  ...props
}: Omit<DonutChartProps, 'accessibilityLabel'> & { title: string }) {
  return (
    <ContentStack gap="compact">
      <Typography.Body emphasis="medium">{title}</Typography.Body>
      <DonutChart accessibilityLabel={title} {...props} />
    </ContentStack>
  );
}
