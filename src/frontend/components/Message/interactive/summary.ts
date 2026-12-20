import { createStore, dataSources, evaluateRoot, isElementNode } from '@openuidev/lang-core';

import { cardComponents } from '@/shared/data/types/generativeUI';

import { type CardSource, inputState, savedCard } from './inputState';
import { formatMeasurement, measurementFormatter } from './measurement';
import {
  canShareValues,
  type Field,
  isTextDraft,
  MAX_PROGRAM_SOURCE_LENGTH,
  readProgram,
} from './program';
import type { AnswerLabels } from './text';
import { catalog, readValidatedStatic, schema } from './validation';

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
  Object.entries(schema.functions ?? {}).flatMap(([name, spec]) => {
    const fn = catalog.functions?.[name]?.fn;
    return fn ? [[name, { ...spec, fn }]] : [];
  }),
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
    const { content } = savedCard(card);
    const validated = readValidatedStatic(content);
    if (!validated) return;
    const { program, result } = validated;
    const { initialState } = inputState(
      card.scope,
      card.source,
      program.fields,
      undefined,
      undefined,
      result.stateDeclarations,
    );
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
      return formatMeasurement(parsed.data, labels.locale);
    };
    function lines(value: unknown): string[] {
      if (Array.isArray(value)) return value.flatMap(lines);
      if (!isElementNode(value)) return [];
      const { typeName: name, props: p, componentId } = value;
      const field = fields.get(text(p.label));
      const selected = field && fieldDisplay(field, getState(field.key), labels);
      if (name === 'Card' || name === 'Row' || name === 'Stack' || name === 'Grid') {
        return [text(p.title), ...lines(p.children)];
      }
      const deps = componentId ? sources?.[componentId] : undefined;
      if (!canShareValues(deps, program.fields)) return [];
      switch (name) {
        case 'Button':
        case 'TextField':
        case 'Disclosure':
        case 'Details':
          return [];
        case 'Pages':
        case 'Diagram': {
          if (!Array.isArray(p.keys)) return [];
          const index = p.keys.indexOf(selected);
          if (index < 0) return [];
          const heading = join(p.label, selected);
          if (name === 'Diagram' && Array.isArray(p.details))
            return [heading, text(p.details[index])];
          return [heading, ...lines(Array.isArray(p.children) ? p.children[index] : undefined)];
        }
        case 'Trend': {
          const parsed = cardComponents.Trend.props.omit({ value: true }).safeParse(p);
          if (!parsed.success || !selected) return [];
          const { label, keys, names, series, options } = parsed.data;
          const at = keys.indexOf(selected);
          if (at < 0) return [];
          const format = measurementFormatter(labels.locale, options, labels.missing);
          const amounts = series.map((s) => s[at]);
          const rows = names.map((n, i) => join(n, format(amounts[i])));
          const [a, b] = amounts;
          if (amounts.length === 2 && a != null && b != null && Number.isFinite(b - a)) {
            rows.push(join(names[1] + ' − ' + names[0], format(b - a)));
          }
          return [join(label, selected), ...rows];
        }
        case 'LineChart':
        case 'BarChart':
        case 'Breakdown':
        case 'MetricGroup': {
          const values = p.values;
          if (!Array.isArray(p.labels) || !Array.isArray(values)) return [];
          return [text(p.title), ...p.labels.map((label, i) => join(label, measure(values[i])))];
        }
        case 'Table': {
          const parsed = cardComponents.Table.props.safeParse(p);
          if (!parsed.success) return [];
          const { headers, rows } = parsed.data;
          return rows.map((row) =>
            row.map((cell, i) => headers[i] + ' ' + measure(cell)).join(' · '),
          );
        }
        case 'Metric':
        case 'ValueRow':
          return [join(p.label, measure(p.value), p.detail)];
        case 'Progress':
          return [join(p.label, text(p.percent) + '%')];
        case 'Steps':
          return Array.isArray(p.items)
            ? p.items.map((item, i) => String(i + 1) + '. ' + text(item))
            : [];
        case 'Photo':
          return [
            text(p.caption),
            ...(Array.isArray(p.marks)
              ? p.marks.map((mark) => (Array.isArray(mark) ? text(mark[2]) : ''))
              : []),
          ];
        case 'Source':
          return [text(p.note)];
        case 'Drawing':
          return [text(p.description)];
        default:
          return selected ? [join(p.label, selected)] : [text(p.text)];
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
