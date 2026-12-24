import {
  Accordion,
  AreaChart,
  BarChart,
  LineChart,
  SparklineChart,
  Typography,
  ValueRow,
} from '@cherrystudio/ui/components';
import { ContentStack, useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { useStateField } from '@openuidev/react-lang';
import { useTranslation } from 'react-i18next';

import { measurementFormatter } from '@/frontend/components/Message/interactive';
import { cardComponents } from '@/shared/data/types/generativeUI';

import { SelectionAction } from './cardActions';
import type { CardRenderer, CardRenderers } from './renderers';

function chart(name: 'LineChart' | 'BarChart'): CardRenderer<typeof name> {
  return function Chart({ props: { title, labels, values } }) {
    const { i18n } = useTranslation();
    const locale = i18n.resolvedLanguage ?? i18n.language;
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
      value: values[i],
    }));
    // A valid edit can move the series outside the chart's domain. Keep the
    // controls and the actual values available so the user can adjust it back.
    if (
      values.length < 2 ||
      values.some((n) => !Number.isFinite(n) || (name === 'BarChart' && n < 0))
    ) {
      return (
        <ContentStack gap="compact">
          <Typography.Body emphasis="medium">{title}</Typography.Body>
          {points.map((point) => (
            <Typography.Description key={point.key}>
              {point.label} · {Number.isFinite(point.value) ? point.value : '—'}
            </Typography.Description>
          ))}
        </ContentStack>
      );
    }
    const formatTick = (n: number) => n.toLocaleString(locale, { maximumSignificantDigits: 4 });
    const formatValue = (n: number | null) =>
      n?.toLocaleString(locale, { maximumSignificantDigits: 15 }) ?? '—';
    if (name === 'LineChart') {
      return (
        <ContentStack gap="compact">
          <Typography.Body emphasis="strong">{title}</Typography.Body>
          <LineChart
            accessibilityLabel={title}
            series={['']}
            points={points.map(({ key, label, value }) => ({ key, label, values: [value] }))}
            formatTick={formatTick}
            formatValue={formatValue}
          />
        </ContentStack>
      );
    }
    return (
      <ContentStack gap="compact">
        <Typography.Body emphasis="strong">{title}</Typography.Body>
        <BarChart
          points={points}
          accessibilityLabel={title}
          formatTick={formatTick}
          formatValue={formatValue}
        />
      </ContentStack>
    );
  };
}

const trendData = cardComponents.Trend.props.omit({ value: true });

const trend: CardRenderer<'Trend'> = function Trend({ props, bindSource, statementId }) {
  const { t, i18n } = useTranslation();
  const preserve = useMessageListDisclosureToggle();
  const selected = useStateField(props.label, props.value);
  const parsed = trendData.safeParse(props);
  if (selected.value === undefined) return null;
  if (!parsed.success) return <Typography.Description>{props.label}</Typography.Description>;
  const { keys, names, series, options, label } = parsed.data;
  if (names.length !== series.length || series.some((row) => row.length !== keys.length))
    return null;
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const date =
    options?.axis === 'time'
      ? new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric', timeZone: 'UTC' })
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
  const formatValue = measurementFormatter(locale, options, t('chat.interactive.missing'));
  const formatTick = new Intl.NumberFormat(locale, { maximumSignificantDigits: 4 }).format;
  const rows = points.map(({ values }) =>
    values.map((amount, i) => names[i] + ' ' + formatValue(amount)).join(' · '),
  );
  const list = points.map(({ key }, i) => (
    <ValueRow key={key} label={key} value={rows[i]} variant="detail" />
  ));
  const index = keys.indexOf(selected.value);
  if (
    index < 0 ||
    (options?.mode === 'bar' &&
      (series.length !== 1 || date || series[0].some((n) => n !== null && n < 0))) ||
    (date &&
      points.some(
        (point, i) =>
          point.at === undefined || (i > 0 && point.at <= (points[i - 1].at ?? Infinity)),
      ))
  ) {
    return (
      <ContentStack gap="compact">
        <Typography.Body>{label}</Typography.Body>
        {list}
      </ContentStack>
    );
  }
  return (
    <ContentStack gap="compact">
      <Typography.Body emphasis="strong">{label}</Typography.Body>
      {options?.mode === 'bar' ? (
        <BarChart
          points={points.map(({ key, values }) => ({ key, label: key, value: values[0] }))}
          accessibilityLabel={label}
          formatTick={formatTick}
          formatValue={formatValue}
        />
      ) : options?.mode === 'area' ? (
        <AreaChart
          accessibilityLabel={label}
          points={points.map(({ key, label: pLabel, tick, at, values }) => ({
            key,
            label: pLabel,
            tick,
            at,
            value: values[0],
          }))}
          formatTick={formatTick}
          formatValue={formatValue}
        />
      ) : options?.mode === 'compact' ? (
        <SparklineChart
          accessibilityLabel={label}
          label={names[0]}
          values={points.map(({ values }) => values[0])}
          formatValue={formatValue}
        />
      ) : (
        <LineChart
          accessibilityLabel={label}
          points={points}
          series={names}
          formatValue={formatValue}
          formatTick={formatTick}
        />
      )}
      {options?.ask ? (
        <SelectionAction
          missing={points[index].values.includes(null)}
          componentId={statementId ?? bindSource?.()['data-openui-source']}
          label={options.ask}
          summary={[label, keys[index], rows[index]].join(' · ')}
        />
      ) : null}
      <Accordion type="single" variant="inline" onValueChange={preserve}>
        <Accordion.Item value="data">
          <Accordion.Trigger>{t('chat.interactive.data')}</Accordion.Trigger>
          <Accordion.Content>
            <ContentStack gap="compact">{list}</ContentStack>
          </Accordion.Content>
        </Accordion.Item>
      </Accordion>
    </ContentStack>
  );
};

export const charts = {
  Trend: trend,
  BarChart: chart('BarChart'),
  LineChart: chart('LineChart'),
} satisfies Partial<CardRenderers>;
