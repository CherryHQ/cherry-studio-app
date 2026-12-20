import {
  Accordion,
  Analytics,
  CapacityMeter,
  ProgressBar,
  Typography,
  ValueRow,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { defineComponent } from '@openuidev/react-lang';
import { useTranslation } from 'react-i18next';

import { formatMeasurement } from '@/frontend/components/Message/interactive';
import { cardComponents } from '@/shared/data/types/generativeUI';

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
const metrics = defineComponent({
  name: 'MetricGroup',
  ...cardComponents.MetricGroup,
  component: function Metrics({ props }) {
    const { i18n } = useTranslation();
    const result = cardComponents.MetricGroup.props.safeParse(props);
    if (!result.success) return null;
    const { labels, values } = result.data;
    if (labels.length !== values.length) return null;
    const keys = displayKeys(labels);
    return (
      <Analytics.Columns>
        {labels.map((label, index) => (
          <Analytics.Value
            key={keys[index]}
            label={label}
            value={formatMeasurement(values[index], i18n.resolvedLanguage ?? i18n.language)}
          />
        ))}
      </Analytics.Columns>
    );
  },
});

const table = defineComponent({
  name: 'Table',
  ...cardComponents.Table,
  component: function Table({ props }) {
    const { i18n } = useTranslation();
    const result = cardComponents.Table.props.safeParse(props);
    if (!result.success) return null;
    const { headers, rows } = result.data;
    if (rows.some((row) => row.length !== headers.length)) return null;
    const locale = i18n.resolvedLanguage ?? i18n.language;
    const rowKeys = displayKeys(rows.map((row) => formatMeasurement(row[0], locale)));
    return (
      <Analytics.Table
        headers={headers}
        rows={rows.map((row, i) => ({
          key: rowKeys[i],
          cells: row.map((value) => ({
            text: formatMeasurement(value, locale),
            numeric: typeof value !== 'string',
          })),
        }))}
      />
    );
  },
});

const breakdown = defineComponent({
  name: 'Breakdown',
  ...cardComponents.Breakdown,
  component: function Breakdown({ props }) {
    const { i18n } = useTranslation();
    const result = cardComponents.Breakdown.props.safeParse(props);
    if (!result.success) return null;
    const { title, labels, values } = result.data;
    if (labels.length < 2 || labels.length > 8 || labels.length !== values.length) return null;
    const total = values.reduce((sum, value) => sum + value, 0);
    const hasShares = Number.isFinite(total) && total > 0 && values.every((n) => n >= 0);
    const locale = i18n.resolvedLanguage ?? i18n.language;
    const keys = displayKeys(labels);
    return (
      <ContentStack gap="compact">
        <Typography.Body emphasis="medium">{title}</Typography.Body>
        {values.map((value, index) => {
          const ratio = hasShares ? value / total : undefined;
          const amount = value.toLocaleString(locale, { maximumSignificantDigits: 17 });
          const share = ratio?.toLocaleString(locale, {
            style: 'percent',
            maximumFractionDigits: 1,
          });
          return (
            <Inline gap="compact" key={keys[index]}>
              {ratio !== undefined ? <CapacityMeter.Arc ratio={ratio} /> : null}
              <ContentStack size="remaining">
                <ValueRow
                  label={String(labels[index])}
                  value={share ? `${amount} · ${share}` : amount}
                  variant="detail"
                />
              </ContentStack>
            </Inline>
          );
        })}
      </ContentStack>
    );
  },
});

const progress = defineComponent({
  name: 'Progress',
  ...cardComponents.Progress,
  component: ({ props }) => {
    const { label, percent } = props;
    if (typeof label !== 'string' || !Number.isFinite(percent)) return null;
    if (percent < 0 || percent > 100) {
      return <ValueRow label={label} value={`${Math.round(percent)}%`} variant="detail" />;
    }
    return (
      <ContentStack gap="tight">
        <Typography.Compact>{label}</Typography.Compact>
        <ProgressBar label={label} percent={Math.round(percent)} />
      </ContentStack>
    );
  },
});

const steps = defineComponent({
  name: 'Steps',
  ...cardComponents.Steps,
  component: ({ props }) => {
    const result = cardComponents.Steps.props.safeParse(props);
    if (!result.success) return null;
    const keys = displayKeys(result.data.items);
    return (
      <ContentStack gap="compact">
        {result.data.items.map((item, index) => (
          <Inline align="baseline" gap="compact" key={keys[index]}>
            <Typography.Caption format="numeric">{index + 1}.</Typography.Caption>
            <Typography.Body fit="remaining">{item}</Typography.Body>
          </Inline>
        ))}
      </ContentStack>
    );
  },
});

const details = defineComponent({
  name: 'Details',
  ...cardComponents.Details,
  component: function Details({ props }) {
    const preserveReadingPosition = useMessageListDisclosureToggle();
    const result = cardComponents.Details.props.safeParse(props);
    if (!result.success) return null;
    return (
      <Accordion type="single" variant="inline" onValueChange={preserveReadingPosition}>
        <Accordion.Item value="details">
          <Accordion.Trigger>{result.data.title}</Accordion.Trigger>
          <Accordion.Content>
            <Typography.Body>{result.data.text}</Typography.Body>
          </Accordion.Content>
        </Accordion.Item>
      </Accordion>
    );
  },
});

export const presentation = {
  Heading: defineComponent({
    name: 'Heading',
    ...cardComponents.Heading,
    component: ({ props }) =>
      typeof props.text === 'string' ? (
        <Typography.Body accessibilityRole="header" emphasis="strong">
          {props.text}
        </Typography.Body>
      ) : null,
  }),
  Caption: defineComponent({
    name: 'Caption',
    ...cardComponents.Caption,
    component: ({ props }) => {
      const result = cardComponents.Caption.props.safeParse(props);
      return result.success ? <Typography.Caption>{result.data.text}</Typography.Caption> : null;
    },
  }),
  ValueRow: defineComponent({
    name: 'ValueRow',
    ...cardComponents.ValueRow,
    component: function Detail({ props }) {
      const { i18n } = useTranslation();
      const result = cardComponents.ValueRow.props.safeParse(props);
      if (!result.success) return null;
      const { label, value, detail } = result.data;
      const text = formatMeasurement(value, i18n.resolvedLanguage ?? i18n.language);
      return detail ? (
        <Inline justify="between" wrap gap="compact">
          <ContentStack gap="detail" size="contained">
            <Typography.Body emphasis="medium">{label}</Typography.Body>
            <Typography.Description>{detail}</Typography.Description>
          </ContentStack>
          <Typography.Heading format="numeric" fit="compress">
            {text}
          </Typography.Heading>
        </Inline>
      ) : (
        <ValueRow label={label} value={text} variant="detail" />
      );
    },
  }),
  Steps: steps,
  Details: details,
  Table: table,
  MetricGroup: metrics,
  Breakdown: breakdown,
  Progress: progress,
};
