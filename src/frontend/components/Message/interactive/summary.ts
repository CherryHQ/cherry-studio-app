import { createStore, dataSources, evaluateRoot, isElementNode } from '@openuidev/lang-core';

import { openCardDraft, type CardIdentity } from '@/frontend/data/cardDrafts';
import { cardComponents, cardDefinitions } from '@/shared/data/types/generativeUI';
import {
  canShareValues,
  type Field,
  isTextDraft,
  MAX_PROGRAM_SOURCE_LENGTH,
  readProgram,
} from '@/shared/utils/interactive/program';
import { revisionForBlock } from '@/shared/utils/interactive/revision';
import { catalog, readValidatedStatic, schema } from '@/shared/utils/interactive/validation';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { acceptedEdits, cachedCard, type CardSource } from './inputState';
import { formatMeasurement, measurementFormatter } from './measurement';
import type { AnswerLabels } from './text';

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
  if (Array.isArray(value))
    return value
      .map((i) =>
        typeof i === 'number' ? field.options?.[i] : String(i.id) + ' = ' + String(i.amount),
      )
      .join(', ');
  if (typeof value === 'number') return field.options?.[value] ?? String(value);
  return isTextDraft(field) ? '' : value;
}

// External exports use only the confirmed definition. Reading a local summary
// never needs the protected text store, tools or an action host.
export function summarizeCard(
  card: CardSource,
  labels: AnswerLabels,
  identity?: CardIdentity,
  publicOnly = false,
) {
  try {
    const snapshot = publicOnly ? undefined : cachedCard(card);
    const cached =
      identity && snapshot?.owner && snapshot.owner.partId !== identity.partId
        ? undefined
        : snapshot;
    const version =
      identity?.revision &&
      revisionForBlock(identity.revision, { ...identity, digest: sha256HexOfText(card.source) });
    const content =
      version?.content ??
      (identity?.revision === undefined ? cached?.content : undefined) ??
      card.source;
    const validated = readValidatedStatic(content);
    if (!validated) return;
    const { program, result } = validated;
    const local =
      cached?.state ??
      (!publicOnly && identity
        ? openCardDraft(identity, content, program.fields, undefined, false).values
        : undefined);
    const initialState = acceptedEdits(program.fields, result.stateDeclarations, local);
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
        case 'series': {
          const values = p.values;
          if (!Array.isArray(p.labels) || !Array.isArray(values)) return [];
          return [text(p.title), ...p.labels.map((label, i) => join(label, measure(values[i])))];
        }
        case 'table': {
          const parsed = cardComponents.Table.props.safeParse(p);
          if (!parsed.success) return [];
          const { headers, rows } = parsed.data;
          return rows.map((row) =>
            row.map((cell, i) => headers[i] + ' ' + measure(cell)).join(' · '),
          );
        }
        case 'metric':
          return [join(p.label, measure(p.value), p.detail)];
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
