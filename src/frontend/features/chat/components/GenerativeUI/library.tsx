import { BarChart, Chip, LineChart, Typography } from '@cherrystudio/ui/components';
import { CardContainer, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { createLibrary, defineComponent } from '@openuidev/react-lang';
import { useState } from 'react';
import { z } from 'zod';

import type { GenerativeComponent } from '@/shared/data/types/generativeUI';

import { controls } from './controls';

const value = z.union([z.number(), z.string()]);

function chart(name: 'LineChart' | 'BarChart') {
  return defineComponent({
    name,
    description: 'Ordered series',
    props: z.object({
      title: z.string(),
      labels: z.array(z.string()),
      values: z.array(z.number()),
    }),
    component: function Chart({ props: { title, labels, values } }) {
      const [index, setIndex] = useState<number>();
      if (labels.length !== values.length) throw new Error('Invalid series');
      const points = labels.map((label, i) => ({ key: String(i), label, value: values[i] }));
      // A valid edit can move the series outside the chart's domain. Keep the
      // controls and the actual values available so the user can adjust it back.
      if (values.some((n) => !Number.isFinite(n) || (name === 'BarChart' && n < 0))) {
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
      const selected = points[index ?? points.length - 1];
      const summary = `${selected.label} · ${selected.value}`;
      return (
        <ContentStack gap="compact">
          <Typography.Body emphasis="medium">{title}</Typography.Body>
          {name === 'LineChart' ? (
            <LineChart accessibilityLabel={title} points={points} />
          ) : (
            <>
              <Typography.Description>{summary}</Typography.Description>
              <BarChart
                points={points}
                accessibilityLabel={title}
                accessibilityValueText={summary}
                selectedIndex={index}
                onSelectIndex={setIndex}
                formatTick={String}
              />
            </>
          )}
        </ContentStack>
      );
    },
  });
}

const content = {
  ...controls,
  BarChart: chart('BarChart'),
  LineChart: chart('LineChart'),
  Text: defineComponent({
    name: 'Text',
    description: 'Plain text',
    props: z.object({ text: value }),
    component: ({ props }) => <Typography.Body>{value.parse(props.text)}</Typography.Body>,
  }),
  Badge: defineComponent({
    name: 'Badge',
    description: 'Short tag',
    props: z.object({ text: value }),
    component: ({ props }) => (
      <Inline>
        <Chip.Tag>
          <Chip.Label>{value.parse(props.text)}</Chip.Label>
        </Chip.Tag>
      </Inline>
    ),
  }),
  Metric: defineComponent({
    name: 'Metric',
    description: 'Calculated result',
    props: z.object({ label: z.string(), value }),
    component: ({ props }) => (
      <ContentStack gap="tight">
        <Typography.Description>{props.label}</Typography.Description>
        <Typography.SubsectionTitle format="numeric">
          {value.parse(props.value)}
        </Typography.SubsectionTitle>
      </ContentStack>
    ),
  }),
};

const children = z.array(z.unknown());
export const components = {
  ...content,
  Stack: defineComponent({
    name: 'Stack',
    description: 'Vertical group',
    props: z.object({ children }),
    component: ({ props, renderNode }) => (
      <ContentStack gap="item">{renderNode(props.children)}</ContentStack>
    ),
  }),
  Row: defineComponent({
    name: 'Row',
    description: 'Wrapping row',
    props: z.object({ children }),
    component: ({ props, renderNode }) => (
      <Inline wrap gap="item" align="start">
        {renderNode(props.children)}
      </Inline>
    ),
  }),
  Card: defineComponent({
    name: 'Card',
    description: 'Root',
    props: z.object({ title: z.string(), children }),
    component: ({ props, renderNode }) => (
      <CardContainer bordered>
        <ContentStack gap="group">
          <Typography.Heading>{props.title}</Typography.Heading>
          {renderNode(props.children)}
        </ContentStack>
      </CardContainer>
    ),
  }),
} satisfies Record<GenerativeComponent, unknown>;

export const library = createLibrary({ root: 'Card', components: Object.values(components) });
