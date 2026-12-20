import {
  Accordion,
  Badge,
  Button,
  InteractionCard,
  PageControls,
  Typography,
} from '@cherrystudio/ui/components';
import {
  AdaptiveGrid,
  ContentStack,
  Inline,
  useMessageListDisclosureToggle,
} from '@cherrystudio/ui/layout';
import { isElementNode } from '@openuidev/lang-core';
import {
  createLibrary,
  defineComponent,
  useDataSources,
  useIsStreaming,
  useRendererQuery,
  useStateField,
} from '@openuidev/react-lang';
import { use } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { formatMeasurement } from '@/frontend/components/Message/interactive';
import {
  cardComponents,
  cardExtensions,
  type GenerativeComponent,
} from '@/shared/data/types/generativeUI';

import { CardActions, CardButton } from './cardActions';
import { charts } from './charts';
import { controls } from './controls';
import { illustrations } from './illustrations';
import { presentation } from './presentation';

// New bindings can spend one render waiting for the OpenUI store to initialize.
// Keep already rendered siblings mounted while a dependent value is pending.
const value = z.union([z.number(), z.string()]);

const content = {
  ...controls,
  ...presentation,
  ...illustrations,
  Button: defineComponent({ name: 'Button', ...cardComponents.Button, component: CardButton }),
  ...charts,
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
    component: function Result({ props }) {
      const { i18n } = useTranslation();
      const result = cardComponents.Metric.props.safeParse(props);
      if (!result.success) return null;
      const { label, value } = result.data;
      return (
        <ContentStack gap="tight">
          <Typography.Description>{label}</Typography.Description>
          <Typography.SectionTitle format="numeric">
            {typeof value === 'object'
              ? formatMeasurement(value, i18n.resolvedLanguage ?? i18n.language)
              : value}
          </Typography.SectionTitle>
        </ContentStack>
      );
    },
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
  Grid: defineComponent({
    name: 'Grid',
    ...cardComponents.Grid,
    component: ({ props, renderNode }) => (
      <AdaptiveGrid layout={props.layout}>{renderNode(props.children)}</AdaptiveGrid>
    ),
  }),
  Pages: defineComponent({
    name: 'Pages',
    ...cardComponents.Pages,
    component: function Pages({ props, renderNode }) {
      const { t } = useTranslation();
      const preserve = useMessageListDisclosureToggle();
      const page = useStateField(props.label, props.value);
      const { keys, children } = props;
      if (!keys?.length || !children || page.value === undefined) return null;
      const index = Math.max(0, keys.indexOf(page.value));
      const go = (i: number) => {
        preserve();
        page.setValue(keys[i]);
      };
      return (
        <ContentStack gap="compact">
          <Inline justify="between" wrap gap="compact">
            <Typography.Body emphasis="strong" accessibilityRole="header" fit="compress">
              {keys[index]}
            </Typography.Body>
            {keys.length > 1 ? (
              <PageControls
                pageLabel={props.label + ', ' + keys[index]}
                countLabel={String(index + 1) + ' / ' + keys.length}
                previousLabel={t('chat.interactive.previous')}
                nextLabel={t('chat.interactive.next')}
                onPrevious={index > 0 ? () => go(index - 1) : undefined}
                onNext={index + 1 < keys.length ? () => go(index + 1) : undefined}
              />
            ) : null}
          </Inline>
          <ContentStack key={keys[index]} gap="compact">
            {renderNode(children[index])}
          </ContentStack>
        </ContentStack>
      );
    },
  }),
  Disclosure: defineComponent({
    name: 'Disclosure',
    ...cardComponents.Disclosure,
    component: function Disclosure({ props, renderNode }) {
      const preserve = useMessageListDisclosureToggle();
      return (
        <Accordion type="single" variant="inline" onValueChange={preserve}>
          <Accordion.Item value="details">
            <Accordion.Trigger>{props.title}</Accordion.Trigger>
            <Accordion.Content>
              <ContentStack gap="compact">{renderNode(props.children)}</ContentStack>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion>
      );
    },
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
    component: function Answer({ props, renderNode }) {
      const { t } = useTranslation();
      const query = useRendererQuery();
      const streaming = useIsStreaming();
      const sources = useDataSources();
      const { fields } = use(CardActions);
      const busy = streaming || fields.some(({ key }) => sources?.state[key] === undefined);
      const first = props.children?.[0];
      const hasTabs = isElementNode(first) && first.typeName === 'Tabs';
      return (
        <InteractionCard.Inline
          title={props.title}
          navigation={hasTabs ? renderNode(first) : undefined}
          busy={busy}
          footer={
            query.errors.length ? (
              <Button variant="secondary" loading={query.isRetrying} onPress={query.retry}>
                {t('common.retry')}
              </Button>
            ) : null
          }
        >
          <ContentStack gap="group">
            {renderNode(hasTabs ? props.children.slice(1) : props.children)}
          </ContentStack>
        </InteractionCard.Inline>
      );
    },
  }),
} satisfies Record<GenerativeComponent, unknown>;

export const library = createLibrary({
  root: 'Card',
  components: Object.values(components),
  ...cardExtensions,
});
