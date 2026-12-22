import {
  Accordion,
  BarChart,
  type BarChartPoint,
  Button,
  PageControls,
  LineChart,
  Typography,
  ValueRow,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { useStateField } from '@openuidev/react-lang';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { measurementFormatter } from '@/frontend/components/Message/interactive';
import { cardComponents } from '@/shared/data/types/generativeUI';

import { SelectionAction } from './cardActions';
import type { CardRenderer, CardRenderers } from './renderers';

function chart(name: 'LineChart' | 'BarChart'): CardRenderer<typeof name> {
  return function Chart({ props: { title, labels, values } }) {
    const [key, setKey] = useState<string>();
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
    const index = points.findIndex((point) => point.key === key);
    const selectedIndex = index < 0 ? undefined : index;
    const select = (i?: number) => setKey(i === undefined ? undefined : points[i]?.key);
    if (name === 'LineChart')
      return (
        <LineChart
          accessibilityLabel={title}
          series={['']}
          points={points.map(({ key, label, value }) => ({ key, label, values: [value] }))}
          selectedIndex={selectedIndex ?? points.length - 1}
          onSelectIndex={select}
          formatTick={(n) => n.toLocaleString(locale, { maximumSignificantDigits: 4 })}
          formatValue={(n) => n?.toLocaleString(locale, { maximumSignificantDigits: 15 }) ?? '—'}
        />
      );
    const selected = points[selectedIndex ?? points.length - 1];
    const summary = `${selected.label} · ${selected.value}`;
    return (
      <ContentStack gap="compact">
        <Typography.Body emphasis="medium">{title}</Typography.Body>

        <Typography.Description>{summary}</Typography.Description>
        <BarChart
          points={points}
          accessibilityLabel={title}
          accessibilityValueText={summary}
          selectedIndex={selectedIndex}
          onSelectIndex={select}
          formatTick={String}
        />
      </ContentStack>
    );
  };
}

function CategoryBars({
  label,
  points,
  rows,
  selectedIndex,
  onSelect,
  formatTick,
}: {
  label: string;
  points: BarChartPoint[];
  rows: string[];
  selectedIndex: number;
  onSelect: (key: string) => void;
  formatTick: (n: number) => string;
}) {
  const [preview, setPreview] = useState<string>();
  const hovered = points.findIndex((point) => point.key === preview);
  const index = hovered < 0 ? selectedIndex : hovered;
  const summary = points[index].label + ' · ' + rows[index];
  return (
    <ContentStack gap="compact">
      <Typography.Body emphasis="strong">{label}</Typography.Body>
      <Typography.Compact format="numeric">{summary}</Typography.Compact>
      <BarChart
        points={points}
        accessibilityLabel={label}
        accessibilityValueText={summary}
        selectedIndex={index}
        onPreviewIndex={(i) => setPreview(i === undefined ? undefined : points[i].key)}
        onSelectIndex={(i) => {
          if (i !== undefined) onSelect(points[i].key);
        }}
        formatTick={formatTick}
      />
    </ContentStack>
  );
}

// A week is a useful inspection window for a month. Zoom is transient and
// does not become a submitted value or a persisted constraint on later edits.
const week = 7;
const trendData = cardComponents.Trend.props.omit({ value: true });

const trend: CardRenderer<'Trend'> = function Trend({ props, bindSource, statementId }) {
  const { t, i18n } = useTranslation();
  const preserve = useMessageListDisclosureToggle();
  const selected = useStateField(props.label, props.value);
  const [windowKey, setWindowKey] = useState<string>();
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
  const canZoom = keys.length > 12 && options?.mode !== 'compact';
  const start = canZoom && windowKey ? keys.indexOf(windowKey) : -1;
  const zoomed = start >= 0 && index >= start && index < start + week;
  const offset = zoomed ? start : 0;
  const visible = zoomed ? points.slice(start, start + week) : points;
  const show = (next: number) => {
    const first = Math.max(0, Math.min(next, keys.length - week));
    preserve();
    setWindowKey(keys[first]);
    if (index < first || index >= first + week)
      selected.setValue(keys[first + Math.floor(week / 2)]);
  };
  return (
    <ContentStack gap="compact">
      {options?.mode === 'bar' ? (
        <CategoryBars
          label={label}
          points={visible.map(({ key, values }) => ({ key, label: key, value: values[0] }))}
          rows={rows.slice(offset, offset + visible.length)}
          selectedIndex={index - offset}
          onSelect={selected.setValue}
          formatTick={formatTick}
        />
      ) : (
        <LineChart
          accessibilityLabel={label}
          selectedIndex={index - offset}
          points={visible}
          series={names}
          mode={options?.mode}
          formatValue={formatValue}
          formatTick={formatTick}
          onSelectIndex={(i) => selected.setValue(visible[i].key)}
        />
      )}
      {canZoom ? (
        <Inline justify="between" wrap gap="compact">
          <Button
            variant="ghost"
            size="sm"
            onPress={() => {
              if (zoomed) {
                preserve();
                setWindowKey(undefined);
              } else show(index - Math.floor(week / 2));
            }}
          >
            {t(zoomed ? 'chat.interactive.fullRange' : 'chat.interactive.zoom')}
          </Button>
          {zoomed ? (
            <PageControls
              countLabel={
                String(start + 1) + '–' + String(start + visible.length) + ' / ' + keys.length
              }
              pageLabel={[visible[0].label, visible[visible.length - 1].label].join(' – ')}
              previousLabel={t('chat.interactive.previous')}
              nextLabel={t('chat.interactive.next')}
              onPrevious={start > 0 ? () => show(start - week) : undefined}
              onNext={start + week < keys.length ? () => show(start + week) : undefined}
            />
          ) : null}
        </Inline>
      ) : null}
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
