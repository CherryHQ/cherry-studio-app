import { createStore, dataSources, evaluateRoot, isElementNode } from '@openuidev/lang-core';

import { cardComponents, cardDefinitions } from '@/shared/data/types/generativeUI';
import { catalog, listElements, readBars, readTable } from '@/shared/utils/interactive';

import { acceptedEdits, cachedCard, type CardSource } from './inputState';
import {
  formatMeasurement,
  formatMetricChange,
  formatTableCell,
  measurementFormatter,
} from './measurement';
import {
  canShareValues,
  type Field,
  isTextDraft,
  MAX_PROGRAM_SOURCE_LENGTH,
  readProgram,
} from './program';
import type { AnswerLabels } from './text';
import { readValidatedStatic, schema } from './validation';

export { observeCardInputs } from './inputState';

// Only the last complete lines are evidence when a transport stops mid-token.
// Never repair a partial expression or start a renderer to recover a heading.
export function interruptedSummary(source: string, incomplete: string) {
  const prefix = source.slice(0, MAX_PROGRAM_SOURCE_LENGTH);
  const lines = prefix.slice(0, prefix.lastIndexOf('\n') + 1);
  const program = readProgram(lines, true);
  if (!program) return incomplete;
  const fields = program.fields.flatMap(({ label, initial, options }) =>
    typeof initial === 'number' && !options ? [label + ' · ' + initial] : [],
  );
  return [program.title, ...fields, incomplete].filter(Boolean).join('\n');
}

const functions = Object.fromEntries(
  Object.entries(schema.functions ?? {}).map(([name, spec]) => [
    name,
    { ...spec, fn: catalog.functions[name].fn },
  ]),
);

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const join = (...values: unknown[]) => values.map(text).filter(Boolean).join(' · ');

function fieldDisplay(field: Field, value: unknown, labels: AnswerLabels) {
  if (!field.accepts(value)) return '';
  if (typeof value === 'boolean') return value ? labels.on : labels.off;
  if (Array.isArray(value)) return value.map((i) => field.options?.[i]).join(', ');
  if (typeof value === 'number') return field.options?.[value] ?? String(value);
  return field.inspection ? value : '';
}

// Copy, share and a deliberate quote use the same accepted inputs as the
// renderer. Evaluation is read-only. It has neither tools nor an action host.
export function summarizeCard(card: CardSource, labels: AnswerLabels) {
  try {
    const cached = cachedCard(card);
    const validated = readValidatedStatic(cached?.content ?? card.source);
    if (!validated) return;
    const { program, result } = validated;
    const initialState = acceptedEdits(program.fields, result.stateDeclarations, cached?.state);
    const fields = new Map(program.fields.map((f) => [f.label, f]));
    const privateKeys = new Set(program.fields.filter(isTextDraft).map((f) => f.key));
    const store = createStore();
    // A text draft and any projection of that draft are private. Do not place
    // them in the value store used for an outward-facing representation.
    for (const key of privateKeys) delete initialState[key];
    store.initialize(result.stateDeclarations, initialState);
    const getState = (key: string) => (privateKeys.has(key) ? undefined : store.get(key));
    const root = evaluateRoot(result, {
      ctx: { getState, resolveRef: () => undefined, functions, actions: schema.actions },
      store,
      library: catalog,
    });
    const sources = dataSources(result)?.components;
    const measure = (value: unknown) => {
      const parsed = cardComponents.Metric.props.shape.value.safeParse(value);
      if (!parsed.success) return '';
      return formatMeasurement(parsed.data, labels.format);
    };
    function lines(value: unknown): string[] {
      if (Array.isArray(value)) return value.flatMap(lines);
      if (!isElementNode(value)) return [];
      const { typeName: name, props: p, componentId } = value;
      const projection = cardDefinitions.get(name)?.summary;
      if (!projection || projection === 'omit') return [];
      if (projection === 'group') {
        return [text(p.title), ...lines(p.children)];
      }
      const deps = componentId ? sources?.[componentId] : undefined;
      if (!canShareValues(deps, program.fields)) return [];
      const field = fields.get(text(p.label));
      const selected = field && fieldDisplay(field, getState(field.key), labels);
      switch (projection) {
        case 'text':
          return [text(p.text)];
        case 'alert':
          return [join(p.title, p.text)];
        case 'list': {
          // A local preview only shortens the on-screen list. Project each
          // shareable row in reading order, including those behind the toggle.
          return listElements(p.children).flatMap((item, index) => {
            const line = join(...lines(item));
            if (!line) return [];
            const prefix =
              p.marker === 'number' ? String(index + 1) + '. ' : p.marker === 'bullet' ? '• ' : '';
            return [prefix + line];
          });
        }
        case 'listItem': {
          const parsed = cardComponents.ListItem.props.safeParse(p);
          if (!parsed.success) return [];
          const { title, options, children } = parsed.data;
          return [join(title, options?.description, measure(options?.value), ...lines(children))];
        }
        case 'field':
          return selected ? [join(p.label, selected)] : [];
        case 'page': {
          if (!Array.isArray(p.keys)) return [];
          const index = p.keys.indexOf(selected);
          if (index < 0) return [];
          const heading = join(p.label, selected);
          if (name === 'Diagram' && Array.isArray(p.details))
            return [heading, text(p.details[index])];
          return [heading, ...lines(Array.isArray(p.children) ? p.children[index] : undefined)];
        }
        case 'trend': {
          const parsed = cardComponents.Trend.props.omit({ value: true }).safeParse(p);
          if (!parsed.success || !selected) return [];
          const { label, keys, names, series, options } = parsed.data;
          const at = keys.indexOf(selected);
          if (at < 0) return [];
          const format = measurementFormatter(labels.format, options, labels.missing);
          const amounts = series.map((s) => s[at]);
          const rows = names.map((n, i) => join(n, format(amounts[i])));
          const [a, b] = amounts;
          if (amounts.length === 2 && a != null && b != null && Number.isFinite(b - a)) {
            rows.push(join(names[1] + ' − ' + names[0], format(b - a)));
          }
          return [join(label, selected), ...rows];
        }
        case 'bars': {
          const bars = readBars(p);
          if (!bars) return [];
          const format = measurementFormatter(labels.format, bars.options, labels.missing);
          return [
            bars.title,
            ...bars.points.map(({ label, values }) =>
              join(
                label,
                ...values.map((amount, i) =>
                  [bars.names[i], format(amount)].filter(Boolean).join(' '),
                ),
              ),
            ),
          ];
        }
        case 'series': {
          const values = p.values;
          if (!Array.isArray(p.labels) || !Array.isArray(values)) return [];
          return [text(p.title), ...p.labels.map((label, i) => join(label, measure(values[i])))];
        }
        case 'table': {
          const table = readTable(p);
          if (!table) return [];
          // Buttons and local browsing state are not part of the source data.
          const { headers, rows } = table;
          return rows.map((row) =>
            row
              .map((cell, i) => headers[i] + ' ' + formatTableCell(cell, labels.format))
              .join(' · '),
          );
        }
        case 'metric': {
          const change = cardComponents.Metric.props.shape.change.safeParse(p.change);
          return [
            join(
              p.label,
              measure(p.value),
              p.detail,
              change.success && change.data ? formatMetricChange(change.data, labels.format) : '',
            ),
          ];
        }
        case 'progress':
          return [
            join(
              p.label,
              typeof p.percent === 'number' && Number.isFinite(p.percent)
                ? labels.format.percent(p.percent / 100, { maximumSignificantDigits: 15 })
                : labels.missing,
            ),
          ];
        case 'steps':
          return Array.isArray(p.items)
            ? p.items.map((item, i) => String(i + 1) + '. ' + text(item))
            : [];
        case 'photo':
          return [
            text(p.caption),
            ...(Array.isArray(p.marks)
              ? p.marks.map((mark) => (Array.isArray(mark) ? text(mark[2]) : ''))
              : []),
          ];
        case 'source':
          return [text(p.note)];
        case 'drawing':
          return [text(p.description)];
      }
    }
    const summary = lines(root)
      .map((line) => line.trim())
      .filter(Boolean);
    return summary.join('\n') || undefined;
  } catch {
    return undefined;
  }
}
