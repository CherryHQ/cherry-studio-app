import type { NshPartBinding, NshTranscriptPart } from '@cherrystudio/ui/components';
import {
  createLibrary,
  useStateField,
  useRendererQuery,
  useDataSources,
  useRenderNode,
} from '@openuidev/react-lang';
import { createContext, use, useId, useLayoutEffect, useMemo, type ReactNode } from 'react';

import {
  cardLibraryDefinition,
  evaluateCard,
  formatMeasurement,
  measurementFormatter,
} from '@/frontend/components/Message/interactive';
import { useI18n } from '@/frontend/i18n';
import { cardComponents } from '@/shared/data/types/generativeUI';

import { useCardHost } from '../ChatWorkspace/context/ChatMessageBlocks';
import type { NshCardSource } from '../ChatWorkspace/utils/nshRows';
import { useCardButton } from './cardActions';
import { toggleChoice, useCardNumber, useCardText } from './controls';
import { GenerativeUI } from './GenerativeUI';
import { displayKeys } from './presentation';
import type { CardRenderer, CardRenderers } from './renderers';

type Slot = { id: string; name: string; bind: NshPartBinding };
const Position = createContext<Slot | null>(null);
type Change = NonNullable<Parameters<NshPartBinding>[3]>;

// Keep OpenUI's controller, form and evaluated expressions in Cherry. These
// renderers register display values and actions without mounting native views.
function Part({
  part,
  change,
  press,
  children,
}: {
  part: NshTranscriptPart;
  change?: Change;
  press?: () => void;
  children?: ReactNode[];
}) {
  const position = use(Position)!;
  const token = useId();
  const count = children?.length;
  const slots = useMemo(
    () =>
      count
        ? Array.from({ length: count }, (_, i) => ({ ...position, name: position.name + '.' + i }))
        : undefined,
    [count, position],
  );
  useLayoutEffect(() =>
    position.bind(
      position.id,
      position.name,
      {
        ...part,
        field: change ? token : undefined,
        children: slots?.map((slot) => slot.name),
      },
      change ?? press,
    ),
  );
  return (
    slots?.map((slot, index) => (
      <Position key={slot.name} value={slot}>
        {children?.[index]}
      </Position>
    )) ?? null
  );
}

const root: CardRenderer<'Card'> = function Root({ props, renderNode }) {
  const { t } = useI18n();
  const query = useRendererQuery();
  const items = props.children.map((child) => renderNode(child));
  if (query.errors.length)
    items.push(
      <Part
        key="retry"
        part={{ kind: 'button', label: t('common.retry'), disabled: query.isRetrying }}
        press={query.retry}
      />,
    );
  return <Part part={{ kind: 'card', label: props.title }}>{items}</Part>;
};

function group(kind: 'row' | 'stack' | 'grid'): CardRenderer<'Stack'> {
  return ({ props, renderNode }) => (
    <Part part={{ kind, label: '' }}>{props.children.map((child) => renderNode(child))}</Part>
  );
}

const pages: CardRenderer<'Pages'> = function Pages({ props, renderNode }) {
  const { keys, children, label } = props;
  const page = useStateField(label, props.value);
  if (page.value === undefined || !keys.length) return null;
  const selected = Math.max(0, keys.indexOf(page.value));
  return (
    <Part
      part={{ kind: 'tabs', label, options: keys, selected: [selected] }}
      change={(index) => {
        if (typeof index === 'number' && Number.isInteger(index) && keys[index] !== undefined)
          page.setValue(keys[index]);
      }}
    >
      {[renderNode(children[selected])]}
    </Part>
  );
};

function number(kind: 'number' | 'slider'): CardRenderer<'Input'> {
  return function NumberField({ props }) {
    const { label, min, max } = props;
    const field = useCardNumber(props);
    if (field.value === undefined) return null;
    return (
      <Part
        part={{
          kind,
          label,
          min,
          max,
          value: kind === 'number' ? field.text : field.value,
          invalid: field.invalid,
        }}
        change={(next) => {
          if (kind === 'number' && typeof next === 'string') field.edit(next);
          if (kind === 'slider' && typeof next === 'number') field.slide(next);
        }}
      />
    );
  };
}

const textField: CardRenderer<'TextField'> = function TextField({ props }) {
  const control = useCardText(props);
  if (control.value === undefined) return null;
  return (
    <Part
      part={{
        kind: 'input',
        label: props.label,
        value: control.value,
        maxLength: control.maxLength,
        invalid: control.invalid,
      }}
      change={(next) => {
        if (typeof next === 'string' && next.length <= control.maxLength)
          control.onChangeText(next);
      }}
    />
  );
};

const stepper: CardRenderer<'Stepper'> = function Stepper({ props: { label, value, min, max } }) {
  const { t } = useI18n();
  const field = useStateField(label, value);
  if (field.value === undefined) return null;
  return (
    <Part
      part={{
        kind: 'stepper',
        label,
        min,
        max,
        value: field.value,
        decrease: t('chat.interactive.decrease', { label }),
        increase: t('chat.interactive.increase', { label }),
      }}
      change={(next) => {
        if (typeof next === 'number' && Number.isInteger(next) && next >= min && next <= max)
          field.setValue(next);
      }}
    />
  );
};

const toggle: CardRenderer<'Switch'> = function Toggle({ props: { label, value } }) {
  const field = useStateField(label, value);
  if (field.value === undefined) return null;
  return (
    <Part
      part={{ kind: 'switch', label, value: field.value }}
      change={(next) => {
        if (typeof next === 'boolean') field.setValue(next);
      }}
    />
  );
};

function choice(
  kind: 'choice' | 'tabs',
  multiple = false,
): CardRenderer<'Select' | 'CheckboxGroup'> {
  return function Choice({ props: { label, value, options } }) {
    const field = useStateField(label, value);
    if (field.value === undefined || !options.length) return null;
    const selected = Array.isArray(field.value) ? field.value : [field.value];
    return (
      <Part
        part={{ kind, label, options, multiple, selected }}
        change={(index) => {
          if (typeof index !== 'number' || !Number.isInteger(index) || options[index] === undefined)
            return;
          field.setValue(multiple ? toggleChoice(selected, index) : index);
        }}
      />
    );
  };
}

const button: CardRenderer<'Button'> = function Action({ props }) {
  const action = useCardButton(props);
  if (!action) return null;
  return (
    <Part
      part={{
        kind: 'button',
        label: action.label,
        detail: action.error ?? action.detail,
        disabled: action.disabled || !!action.loading,
      }}
      press={action.onPress}
    />
  );
};

function text(kind: 'heading' | 'caption' | 'text' | 'badge'): CardRenderer<'Text'> {
  return ({ props }) => {
    const result = cardComponents.Text.props.safeParse(props);
    return result.success ? <Part part={{ kind, label: String(result.data.text) }} /> : null;
  };
}

const metric: CardRenderer<'ValueRow'> = function Metric({ props }) {
  const { format } = useI18n();
  const result = cardComponents.ValueRow.props.safeParse(props);
  if (!result.success) return null;
  const { value, label, detail } = result.data;
  return (
    <Part
      part={{
        kind: 'metric',
        label,
        detail,
        value: formatMeasurement(value, format),
      }}
    />
  );
};

const table: CardRenderer<'Table'> = function Table({ props }) {
  const { format } = useI18n();
  const result = cardComponents.Table.props.safeParse(props);
  if (!result.success) return null;
  const { headers, rows } = result.data;
  return (
    <Part
      part={{
        kind: 'table',
        label: '',
        rows: [headers, ...rows.map((row) => row.map((v) => formatMeasurement(v, format)))],
      }}
    />
  );
};

const metrics: CardRenderer<'MetricGroup'> = function Metrics({ props }) {
  const { format } = useI18n();
  const result = cardComponents.MetricGroup.props.safeParse(props);
  if (!result.success) return null;
  const { labels, values } = result.data;
  if (labels.length !== values.length) return null;
  const keys = displayKeys(labels);
  return (
    <Part part={{ kind: 'grid', label: '' }}>
      {labels.map((label, i) => (
        <Part
          key={keys[i]}
          part={{
            kind: 'metric',
            label,
            value: formatMeasurement(values[i], format),
          }}
        />
      ))}
    </Part>
  );
};

const series: CardRenderer<'Breakdown'> = function Series({ props }) {
  const { format } = useI18n();
  const result = cardComponents.Breakdown.props.safeParse(props);
  if (!result.success) return null;
  const { title, labels, values } = result.data;
  const amount = format.numberFormatter({ maximumSignificantDigits: 17 });
  return (
    <Part
      part={{
        kind: 'table',
        label: title,
        rows: labels.map((label, i) => [
          String(label),
          values[i] == null ? '' : amount.format(values[i]),
        ]),
      }}
    />
  );
};

const nodes = {
  Card: root,
  Stack: group('stack'),
  Grid: group('grid'),
  Row: group('row'),
  Pages: pages,
  Disclosure: ({ props, renderNode }) => (
    <Part part={{ kind: 'disclosure', label: props.title }}>
      {props.children.map((child) => renderNode(child))}
    </Part>
  ),
  Heading: text('heading'),
  Text: text('text'),
  Caption: text('caption'),
  Badge: text('badge'),
  Details: ({ props }) => (
    <Part part={{ kind: 'disclosure', label: props.title, detail: props.text }} />
  ),
  Steps: ({ props }) => (
    <Part
      part={{ kind: 'text', label: props.items.map((v, i) => String(i + 1) + '. ' + v).join('\n') }}
    />
  ),
  ValueRow: metric,
  Metric: metric,
  MetricGroup: metrics,
  Table: table,
  Progress: function Progress({ props }) {
    const { format } = useI18n();
    return Number.isFinite(props.percent) ? (
      <Part
        part={{
          kind: 'progress',
          label: props.label + ' · ' + format.percent(Math.round(props.percent) / 100),
          value: props.percent,
        }}
      />
    ) : null;
  },
  Input: number('number'),
  Slider: number('slider'),
  TextField: textField,
  Stepper: stepper,
  Switch: toggle,
  Tabs: choice('tabs'),
  Select: choice('choice'),
  RadioGroup: choice('choice'),
  CheckboxGroup: choice('choice', true),
  Button: button,
  Breakdown: series,
  BarChart: series,
  LineChart: series,
  Drawing: ({ props }) => <Part part={{ kind: 'caption', label: props.description }} />,
  Photo: ({ props }) => <Part part={{ kind: 'caption', label: props.caption }} />,
  Source: ({ props }) => <Part part={{ kind: 'caption', label: props.note }} />,
  Diagram: ({ props }) => (
    <Part
      part={{
        kind: 'table',
        label: props.label,
        rows: props.keys.map((v, i) => [v, props.details[i]]),
      }}
    />
  ),
  Trend: function Trend({ props }) {
    const { t, format } = useI18n();
    const amount = measurementFormatter(format, props.options, t('chat.interactive.missing'));
    return (
      <Part
        part={{
          kind: 'table',
          label: props.label,
          rows: [
            ['', ...props.names],
            ...props.keys.map((v, i) => [v, ...props.series.map((row) => amount(row[i] ?? null))]),
          ],
        }}
      />
    );
  },
} satisfies CardRenderers;
// The SDK's default Content mounts native views even with a headless library.
// Use its public composition slot, reading the same live fields and queries.
function CardContent({ result }: { result: Parameters<typeof evaluateCard>[0] }) {
  const data = useDataSources();
  const render = useRenderNode();
  if (!data) return null;
  const node = evaluateCard(
    result,
    (key) => data.state[key],
    (key) => data.queries[key]?.data,
  );
  return render(node);
}
const components = {
  library: createLibrary(cardLibraryDefinition((name) => nodes[name])),
  content: (result: Parameters<typeof evaluateCard>[0]) => <CardContent result={result} />,
};

export function NshCard({
  card,
  id,
  messageId,
  bind,
}: {
  card: NshCardSource;
  id: string;
  messageId: string;
  bind: NshPartBinding;
}) {
  const host = useCardHost(card.sessionId, messageId);
  const position = useMemo(() => ({ id, name: card.key, bind }), [id, card.key, bind]);
  return (
    <Position value={position}>
      <GenerativeUI
        components={components}
        scope={card.scope}
        source={card.source}
        host={host}
        fallback={null}
      />
    </Position>
  );
}
