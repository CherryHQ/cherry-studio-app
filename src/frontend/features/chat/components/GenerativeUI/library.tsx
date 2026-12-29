import { CardContent, InteractionCard } from '@cherrystudio/ui/components';
import { isElementNode } from '@openuidev/lang-core';
import {
  createLibrary,
  useDataSources,
  useIsStreaming,
  useRendererQuery,
  useStateField,
} from '@openuidev/react-lang';
import { use } from 'react';

import { useI18n } from '@/frontend/i18n';
import { cardComponents } from '@/shared/data/types/generativeUI';
import { cardLibraryDefinition } from '@/shared/utils/interactive';

import { CardActions, CardButton } from './cardActions';
import { charts } from './charts';
import { content } from './content';
import { controls } from './controls';
import { illustrations } from './illustrations';
import { presentation } from './presentation';
import type { CardRenderers } from './renderers';

// New bindings can spend one render waiting for the OpenUI store to initialize.
// Keep already rendered siblings mounted while a dependent value is pending.
const value = cardComponents.Text.props.shape.text;

const renderers = {
  ...controls,
  ...content,
  ...presentation,
  ...illustrations,
  Button: CardButton,
  ...charts,
  Text: ({ props }) =>
    props.text == null ? null : <CardContent.Text>{value.parse(props.text)}</CardContent.Text>,
  Stack: ({ props, renderNode }) => (
    <CardContent.Stack>{renderNode(props.children)}</CardContent.Stack>
  ),
  Grid: ({ props, renderNode }) => (
    <CardContent.Grid layout={props.layout}>{renderNode(props.children)}</CardContent.Grid>
  ),
  Pages: function Pages({ props, renderNode }) {
    const { t } = useI18n();
    const page = useStateField(props.label, props.value);
    const { keys, children } = props;
    if (!keys?.length || !children || page.value === undefined) return null;
    const index = Math.max(0, keys.indexOf(page.value));
    return (
      <CardContent.Pages
        label={props.label}
        titles={keys}
        index={index}
        previousLabel={t('chat.interactive.previous')}
        nextLabel={t('chat.interactive.next')}
        onChange={(i) => page.setValue(keys[i])}
      >
        {renderNode(children[index])}
      </CardContent.Pages>
    );
  },
  Disclosure: ({ props, renderNode }) => (
    <CardContent.Disclosure title={props.title}>
      {renderNode(props.children)}
    </CardContent.Disclosure>
  ),
  Row: ({ props: { children, ...flow }, renderNode }) => (
    <CardContent.Row flow={flow}>{renderNode(children)}</CardContent.Row>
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
            <CardContent.Action
              label={t('common.retry')}
              loading={query.isRetrying}
              onPress={query.retry}
            />
          ) : !streaming && query.refresh && !hasDedicatedRefresh ? (
            <CardContent.Action
              label={t('chat.interactive.refresh')}
              disabled={query.isLoading}
              loading={query.isLoading}
              onPress={query.refresh}
            />
          ) : null
        }
      >
        <CardContent.Group>
          {renderNode(hasTabs ? props.children.slice(1) : props.children)}
        </CardContent.Group>
      </InteractionCard.Inline>
    );
  },
} satisfies CardRenderers;

export const library = createLibrary(cardLibraryDefinition((name) => renderers[name]));
