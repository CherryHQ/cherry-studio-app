import { Analytics, CardContent, ContentList } from '@cherrystudio/ui/components';

import { formatMeasurement, formatTableCell } from '@/frontend/components/Message/interactive';
import { useI18n } from '@/frontend/i18n';
import { cardComponents } from '@/shared/data/types/generativeUI';
import { readTable } from '@/shared/utils/interactive';

import type { CardRenderer, CardRenderers } from './renderers';

// Labels can repeat. Keep row identity independent of live values and unrelated inserts.
function displayKeys(labels: readonly (string | number)[]) {
  const occurrences = new Map<string, number>();
  return labels.map((label) => {
    const name = String(label);
    const occurrence = occurrences.get(name) ?? 0;
    occurrences.set(name, occurrence + 1);
    return `${name}-${occurrence}`;
  });
}

// Expressions can resolve after their siblings or change shape as the user edits a field.
// Keep the controls mounted while a derived display has no usable data.
const metrics: CardRenderer<'MetricGroup'> = function Metrics({ props }) {
  const { format } = useI18n();
  const result = cardComponents.MetricGroup.props.safeParse(props);
  if (!result.success) return null;
  const { labels, values } = result.data;
  if (labels.length !== values.length) return null;
  const keys = displayKeys(labels);
  return (
    <CardContent.Metrics
      items={labels.map((label, index) => ({
        key: keys[index],
        label,
        value: formatMeasurement(values[index], format),
      }))}
    />
  );
};

const table: CardRenderer<'Table'> = function Table({ props, renderNode }) {
  const { format, locale, t } = useI18n();
  const data = readTable(props);
  if (!data) return null;
  const { headers, rows, options, children } = data;
  const rowKeys = displayKeys(rows.map((row) => formatTableCell(row[0], format)));
  const column = options?.filter ? headers.indexOf(options.filter) : -1;
  return (
    <Analytics.Table
      key={JSON.stringify([headers, options?.filter])}
      headers={headers}
      sort={
        options?.sortable
          ? {
              locale,
              label: t('chat.interactive.sort'),
              withFilterLabel: t('chat.interactive.sortAndFilter'),
              ascending: t('chat.interactive.sortAscending'),
              descending: t('chat.interactive.sortDescending'),
              reset: t('chat.interactive.sortReset'),
            }
          : undefined
      }
      filter={
        column >= 0
          ? {
              column,
              label: t('common.filter'),
              allLabel: t('chat.interactive.fullRange'),
            }
          : undefined
      }
      rows={rows.map((row, i) => ({
        key: rowKeys[i],
        action: children?.[i] ? renderNode(children[i]) : undefined,
        cells: row.map((cell) => {
          const text = formatTableCell(cell, format);
          if (typeof cell === 'object' && 'badge' in cell) {
            return {
              text,
              numeric: false,
              badge: { tone: cell.tone },
            };
          }
          return {
            text,
            numeric: typeof cell !== 'string',
            sortValue: typeof cell === 'object' ? cell.amount : cell,
          };
        }),
      }))}
    />
  );
};

const breakdown: CardRenderer<'Breakdown'> = function Breakdown({ props }) {
  const { format } = useI18n();
  const result = cardComponents.Breakdown.props.safeParse(props);
  if (!result.success) return null;
  const { title, labels, values } = result.data;
  if (labels.length < 2 || labels.length > 8 || labels.length !== values.length) return null;
  const keys = displayKeys(labels);
  const formatAmount = (value: number | null) =>
    value === null ? '—' : format.number(value, { maximumSignificantDigits: 17 });
  const formatPercent = (ratio: number) => format.percent(ratio, { maximumFractionDigits: 1 });
  return (
    <CardContent.Breakdown
      title={title}
      items={labels.map((label, index) => ({
        key: keys[index],
        label: String(label),
        value: values[index],
      }))}
      formatValue={formatAmount}
      formatPercent={formatPercent}
    />
  );
};

const progress: CardRenderer<'Progress'> = function Progress({ props }) {
  const { format } = useI18n();
  const { label, percent } = props;
  if (typeof label !== 'string' || !Number.isFinite(percent)) return null;
  return (
    <CardContent.Progress
      label={label}
      percent={percent}
      value={format.percent(Math.round(percent) / 100)}
    />
  );
};

const steps: CardRenderer<'Steps'> = ({ props }) => {
  const result = cardComponents.Steps.props.safeParse(props);
  return result.success ? <ContentList marker="number">{result.data.items}</ContentList> : null;
};

const details: CardRenderer<'Details'> = ({ props }) => {
  const result = cardComponents.Details.props.safeParse(props);
  if (!result.success) return null;
  return (
    <CardContent.Disclosure title={result.data.title}>
      <CardContent.Text>{result.data.text}</CardContent.Text>
    </CardContent.Disclosure>
  );
};

export const presentation = {
  Heading: ({ props }) =>
    typeof props.text === 'string' ? <CardContent.Heading>{props.text}</CardContent.Heading> : null,
  Caption: ({ props }) => {
    const result = cardComponents.Caption.props.safeParse(props);
    return result.success ? <CardContent.Caption>{result.data.text}</CardContent.Caption> : null;
  },
  ValueRow: function Detail({ props }) {
    const { format } = useI18n();
    const result = cardComponents.ValueRow.props.safeParse(props);
    if (!result.success) return null;
    const { label, value, detail } = result.data;
    return (
      <CardContent.Detail label={label} detail={detail} value={formatMeasurement(value, format)} />
    );
  },
  Steps: steps,
  Details: details,
  Table: table,
  MetricGroup: metrics,
  Breakdown: breakdown,
  Progress: progress,
} satisfies Partial<CardRenderers>;
