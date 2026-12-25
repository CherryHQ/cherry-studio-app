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
  useDataSources,
  useIsStreaming,
  useRendererQuery,
  useStateField,
} from '@openuidev/react-lang';
import { use } from 'react';

import { formatMeasurement } from '@/frontend/components/Message/interactive';
import { useI18n } from '@/frontend/i18n';
import { cardComponents } from '@/shared/data/types/generativeUI';
import { cardLibraryDefinition } from '@/shared/utils/interactive';

import { CardActions, CardButton } from './cardActions';
import { charts } from './charts';
import { controls } from './controls';
import { illustrations } from './illustrations';
import { presentation } from './presentation';
import type { CardRenderers } from './renderers';

// New bindings can spend one render waiting for the OpenUI store to initialize.
// Keep already rendered siblings mounted while a dependent value is pending.
const value = cardComponents.Text.props.shape.text;

const renderers = {
  ...controls,
  ...presentation,
  ...illustrations,
  Button: CardButton,
  ...charts,
  Text: ({ props }) =>
    props.text == null ? null : <Typography.Body>{value.parse(props.text)}</Typography.Body>,
  Badge: ({ props }) =>
    props.text == null ? null : (
      <Inline>
        <Badge accessible label={String(value.parse(props.text))} />
      </Inline>
    ),
  Metric: function Result({ props }) {
    const { format } = useI18n();
    const result = cardComponents.Metric.props.safeParse(props);
    if (!result.success) return null;
    const { label, value } = result.data;
    return (
      <ContentStack gap="tight">
        <Typography.Description>{label}</Typography.Description>
        <Typography.SectionTitle format="numeric">
          {typeof value === 'object' ? formatMeasurement(value, format) : value}
        </Typography.SectionTitle>
      </ContentStack>
    );
  },
  Stack: ({ props, renderNode }) => (
    <ContentStack gap="item">{renderNode(props.children)}</ContentStack>
  ),
  Grid: ({ props, renderNode }) => (
    <AdaptiveGrid layout={props.layout}>{renderNode(props.children)}</AdaptiveGrid>
  ),
  Pages: function Pages({ props, renderNode }) {
    const { t } = useI18n();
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
  Disclosure: function Disclosure({ props, renderNode }) {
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
  Row: ({ props, renderNode }) => (
    <Inline wrap gap="item" align="start">
      {renderNode(props.children)}
    </Inline>
  ),
  Card: function Answer({ props, renderNode }) {
    const { t } = useI18n();
    const query = useRendererQuery();
    const streaming = useIsStreaming();
    const sources = useDataSources();
    const { fields, active } = use(CardActions);
    // A page can hide a refresh button. Keep the footer for any uncovered query.
    const refreshes = new Set<string>();
    for (const control of active ?? []) {
      if (typeof control !== 'string') refreshes.add(control.query);
    }
    const hasDedicatedRefresh =
      sources && Object.keys(sources.queries).every((id) => refreshes.has(id));
    const busy = streaming || fields.some(({ key }) => sources?.state[key] === undefined);
    const first = props.children?.[0];
    const hasTabs = isElementNode(first) && first.typeName === 'Tabs';
    return (
      <InteractionCard.Inline
        title={props.title}
        surface={props.surface}
        navigation={hasTabs ? renderNode(first) : undefined}
        busy={busy}
        footer={
          query.errors.length ? (
            <Button variant="secondary" loading={query.isRetrying} onPress={query.retry}>
              {t('common.retry')}
            </Button>
          ) : !streaming && query.refresh && !hasDedicatedRefresh ? (
            <Button
              variant="secondary"
              disabled={query.isLoading}
              loading={query.isLoading}
              onPress={query.refresh}
            >
              {t('chat.interactive.refresh')}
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
} satisfies CardRenderers;

export const library = createLibrary(cardLibraryDefinition((name) => renderers[name]));
