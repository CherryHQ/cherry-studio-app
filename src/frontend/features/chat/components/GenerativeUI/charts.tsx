import { CardContent } from '@cherrystudio/ui/components';
import { useStateField } from '@openuidev/react-lang';

import { measurementFormatter } from '@/frontend/components/Message/interactive';
import { useI18n } from '@/frontend/i18n';
import { cardComponents } from '@/shared/data/types/generativeUI';
import { readBars } from '@/shared/utils/interactive';

import { SelectionAction } from './cardActions';
import type { CardRenderer, CardRenderers } from './renderers';

const line: CardRenderer<'LineChart'> = function Line({ props: { title, labels, values } }) {
  const { format } = useI18n();
  if (
    !labels?.length ||
    !values?.length ||
    labels.length !== values.length ||
    values.some((n) => n === undefined)
  )
    return null;
  const points = labels.map((label, i) => ({
    key: JSON.stringify([label, labels.slice(0, i).filter((value) => value === label).length]),
    label: String(label),
    values: [values[i]],
  }));
  return (
    <CardContent.Chart
      title={title}
      mode="line"
      series={[]}
      points={points}
      formatTick={format.numberFormatter({ maximumSignificantDigits: 4 }).format}
      formatValue={(n) =>
        n == null || !Number.isFinite(n) ? '—' : format.number(n, { maximumSignificantDigits: 15 })
      }
    />
  );
};

const bars: CardRenderer<'BarChart'> = function Bars({ props }) {
  const { t, format } = useI18n();
  const data = readBars(props);
  if (!data) return null;
  const { title, mode, points, names, options } = data;
  return (
    <CardContent.Chart
      title={title}
      mode={mode === 'single' ? 'bar' : mode}
      points={points}
      series={names}
      formatValue={measurementFormatter(format, options, t('chat.interactive.missing'))}
      formatTick={format.numberFormatter({ maximumSignificantDigits: 4 }).format}
      dataLabel={names.length ? t('chat.interactive.data') : undefined}
    />
  );
};

const trendData = cardComponents.Trend.props.omit({ value: true });

const trend: CardRenderer<'Trend'> = function Trend({ props, bindSource, statementId }) {
  const { t, format } = useI18n();
  const selected = useStateField(props.label, props.value);
  const parsed = trendData.safeParse(props);
  if (selected.value === undefined) return null;
  if (!parsed.success) return <CardContent.Description>{props.label}</CardContent.Description>;
  const { keys, names, series, options, label } = parsed.data;
  if (names.length !== series.length || series.some((row) => row.length !== keys.length))
    return null;
  const date =
    options?.axis === 'time'
      ? format.dateFormatter({ month: 'numeric', day: 'numeric', timeZone: 'UTC' })
      : undefined;
  const points = keys.map((key, index) => {
    const isDateKey = !!date && /^\d{4}-\d{2}-\d{2}$/.test(key);
    const parsedDate = isDateKey ? Date.parse(key) : undefined;
    const isValidDate =
      parsedDate !== undefined &&
      Number.isFinite(parsedDate) &&
      new Date(parsedDate).toISOString().slice(0, 10) === key;
    const clockMatch = date ? /^(\d{2}):(\d{2})$/.exec(key) : null;
    const hours = clockMatch ? Number(clockMatch[1]) : -1;
    const minutes = clockMatch ? Number(clockMatch[2]) : -1;
    const isValidClock = hours >= 0 && hours < 24 && minutes >= 0 && minutes < 60;
    const at = isValidDate
      ? parsedDate
      : isValidClock
        ? (hours * 60 + minutes) * 60_000
        : undefined;
    return {
      key,
      label: key,
      at,
      tick: isValidDate ? date?.format(parsedDate) : isValidClock ? key : undefined,
      values: series.map((row) => row[index]),
    };
  });
  const formatValue = measurementFormatter(format, options, t('chat.interactive.missing'));
  const formatTick = format.numberFormatter({ maximumSignificantDigits: 4 }).format;
  const index = keys.indexOf(selected.value);
  const valid =
    index >= 0 &&
    !(options?.mode === 'bar' && (series.length !== 1 || date)) &&
    !(
      date &&
      points.some(
        (point, i) =>
          point.at === undefined || (i > 0 && point.at <= (points[i - 1].at ?? Infinity)),
      )
    );
  const selection = valid && options?.ask ? points[index] : undefined;
  return (
    <CardContent.Chart
      title={label}
      points={points}
      series={names}
      mode={valid ? (options?.mode ?? 'line') : 'values'}
      formatTick={formatTick}
      formatValue={formatValue}
      dataLabel={t('chat.interactive.data')}
      action={
        selection && options?.ask ? (
          <SelectionAction
            missing={selection.values.includes(null)}
            componentId={statementId ?? bindSource?.()['data-openui-source']}
            label={options.ask}
            summary={[
              label,
              selection.key,
              ...selection.values.map((amount, i) => names[i] + ' ' + formatValue(amount)),
            ].join(' · ')}
          />
        ) : null
      }
    />
  );
};

export const charts = {
  Trend: trend,
  BarChart: bars,
  LineChart: line,
} satisfies Partial<CardRenderers>;
