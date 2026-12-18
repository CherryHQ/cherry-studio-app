import { Badge, BarChart, LineChart, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { createLibrary, defineComponent } from '@openuidev/react-lang';
import { useState } from 'react';
import { z } from 'zod';

import {
  cardComponents,
  cardExtensions,
  type GenerativeComponent,
} from '@/shared/data/types/generativeUI';

import { CardButton } from './cardActions';
import { controls } from './controls';
import { presentation } from './presentation';

// New bindings can spend one render waiting for the OpenUI store to initialize.
// Keep already rendered siblings mounted while a dependent value is pending.
const value = z.union([z.number(), z.string()]);

function chart(name: 'LineChart' | 'BarChart') {
  return defineComponent({
    name,
    ...cardComponents[name],
    component: function Chart({ props: { title, labels, values } }) {
      const [index, setIndex] = useState<number>();
      if (
        !labels?.length ||
        !values?.length ||
        labels.length !== values.length ||
        values.some((n) => n === undefined)
      )
        return null;
      const points = labels.map((label, i) => ({
        key: String(i),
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
      const selectedIndex = index !== undefined && index < points.length ? index : undefined;
      const selected = points[selectedIndex ?? points.length - 1];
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
                selectedIndex={selectedIndex}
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
  ...presentation,
  Button: defineComponent({ name: 'Button', ...cardComponents.Button, component: CardButton }),
  BarChart: chart('BarChart'),
  LineChart: chart('LineChart'),
  Text: defineComponent({
    name: 'Text',
    ...cardComponents.Text,
    component: ({ props }) =>
      props.text == null ? null : <Typography.Body>{value.parse(props.text)}</Typography.Body>,
  }),
  Badge: defineComponent({
    name: 'Badge',
    ...cardComponents.Badge,
    component: ({ props }) =>
      props.text == null ? null : (
        <Inline>
          <Badge accessible label={String(value.parse(props.text))} />
        </Inline>
      ),
  }),
  Metric: defineComponent({
    name: 'Metric',
    ...cardComponents.Metric,
    component: ({ props }) =>
      props.label == null || props.value == null ? null : (
        <ContentStack gap="tight">
          <Typography.Description>{props.label}</Typography.Description>
          <Typography.SubsectionTitle format="numeric">
            {value.parse(props.value)}
          </Typography.SubsectionTitle>
        </ContentStack>
      ),
  }),
};

export const components = {
  ...content,
  Stack: defineComponent({
    name: 'Stack',
    ...cardComponents.Stack,
    component: ({ props, renderNode }) => (
      <ContentStack gap="item">{renderNode(props.children)}</ContentStack>
    ),
  }),
  Row: defineComponent({
    name: 'Row',
    ...cardComponents.Row,
    component: ({ props, renderNode }) => (
      <Inline wrap gap="item" align="start">
        {renderNode(props.children)}
      </Inline>
    ),
  }),
  Card: defineComponent({
    name: 'Card',
    ...cardComponents.Card,
    component: ({ props, renderNode }) => (
      <ContentStack gap="group">{renderNode(props.children)}</ContentStack>
    ),
  }),
} satisfies Record<GenerativeComponent, unknown>;

export const library = createLibrary({
  root: 'Card',
  components: Object.values(components),
  ...cardExtensions,
});
