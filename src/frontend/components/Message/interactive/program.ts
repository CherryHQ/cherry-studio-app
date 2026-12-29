import {
  ACTION_STEPS,
  type ASTNode,
  autoClose,
  isReactiveSchema,
  parseExpression,
  split,
  tokenize,
  walkAST,
} from '@openuidev/lang-core';
import { z } from 'zod';

import {
  cardComponents,
  cardExtensions,
  cardDefinitions,
  cardRoot,
} from '@/shared/data/types/generativeUI';

export type FieldValue = number | boolean | number[] | string;
export type Field = {
  label: string;
  key: string;
  initial: FieldValue;
  options?: string[];
  // These keys are for browsing. Only an explicit selection action may submit them.
  inspection?: 'Trend' | 'Diagram' | 'Pages';
  accepts: (value: unknown, mode?: 'draft') => value is FieldValue;
};

export function isTextDraft(field: Field) {
  return !field.inspection && typeof field.initial === 'string';
}

// A selected record must never smuggle an unrelated text draft or query value
// into a follow-up, including via a computed series or a dynamic unit.
export function canShareValues(
  sources: { queries: string[]; state: string[] } | undefined,
  fields: Field[],
) {
  return (
    !!sources &&
    !sources.queries.length &&
    !fields.some((field) => isTextDraft(field) && sources.state.includes(field.key))
  );
}

type ResolvedNode = { node: ASTNode; depth: number };
type Resolver = (node: ASTNode, depth: number) => ResolvedNode;
const identity: Resolver = (node, depth) => ({ node, depth });

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Unsupported OpenUI program');
}

function label(node: ASTNode, resolve: Resolver = identity, depth = 0) {
  const { node: resolved } = resolve(node, depth);
  check(
    resolved.k === 'Str' &&
      resolved.v.trim() &&
      resolved.v.length <= 120 &&
      !/[\u0000-\u001f]/u.test(resolved.v),
  );
  return resolved.v;
}

function number(node: ASTNode, resolve: Resolver = identity, depth = 0) {
  const { node: resolved } = resolve(node, depth);
  check(
    resolved.k === 'Num' &&
      Number.isInteger(resolved.v) &&
      resolved.v >= 0 &&
      resolved.v <= 1_000_000,
  );
  return resolved.v;
}

const calendarDay = z.iso.date();
function validDateRange(value: unknown, mode?: 'draft'): value is string {
  if (value === '') return true;
  if (typeof value !== 'string') return false;
  // A single local day is an unfinished edit, never a default or submission.
  if (mode === 'draft' && value.length === 10) return calendarDay.safeParse(value).success;
  if (value.length !== 21) return false;
  const [start, end] = value.split('/');
  return start <= end && calendarDay.safeParse(start).success && calendarDay.safeParse(end).success;
}

function field(
  name: string,
  args: ASTNode[],
  declarations: Map<string, ASTNode>,
  resolve: Resolver,
  depth: number,
): Field {
  const [title, binding, lower, upper] = args;
  check(binding.k === 'StateRef');
  const key = binding.n;
  const node = declarations.get(key);
  check(node);
  const base = { key, label: label(title, resolve, depth) };
  if (name === 'Pages' || name === 'Trend' || name === 'Diagram') {
    const keys = resolve(lower, depth);
    check(
      keys.node.k === 'Arr' &&
        keys.node.els.length >= (name === 'Pages' ? 1 : 2) &&
        keys.node.els.length <= (name === 'Trend' ? 31 : 8),
    );
    const ids = keys.node.els.map((item) => label(item, resolve, keys.depth + 1));
    check(new Set(ids).size === ids.length);
    return {
      ...base,
      initial: label(node),
      inspection: name,
      accepts: (v): v is string => typeof v === 'string' && ids.includes(v),
    };
  }
  if (name === 'DateRange') {
    check(node.k === 'Str');
    return { ...base, initial: node.v, accepts: validDateRange };
  }
  if (name === 'TextField') {
    if (upper) check(resolve(upper, depth).node.k === 'Bool');
    check(node.k === 'Str' && node.v.length <= 512);
    if (lower) {
      const resolved = resolve(lower, depth);
      check(resolved.node.k === 'Obj');
      const rules = Object.fromEntries(
        resolved.node.entries.map(([key, arg]) => {
          const entry = resolve(arg, resolved.depth + 1).node;
          check(entry.k === 'Bool' || entry.k === 'Num');
          return [key, entry.v];
        }),
      );
      cardComponents.TextField.props.shape.rules.parse(rules);
    }
    return {
      ...base,
      initial: node.v,
      accepts: (v): v is string => typeof v === 'string' && v.length <= 512,
    };
  }
  if (name === 'Switch') {
    check(node.k === 'Bool');
    return { ...base, initial: node.v, accepts: (v): v is boolean => typeof v === 'boolean' };
  }
  if (name === 'Slider' || name === 'Input' || name === 'Stepper') {
    const min = number(lower, resolve, depth);
    const max = number(upper, resolve, depth);
    check(min < max);
    return {
      ...base,
      initial: number(node),
      accepts: (v): v is number =>
        typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max,
    };
  }
  const resolvedOptions = resolve(lower, depth);
  check(
    resolvedOptions.node.k === 'Arr' &&
      resolvedOptions.node.els.length >= 2 &&
      resolvedOptions.node.els.length <= (name === 'Tabs' ? 3 : 8),
  );
  const options = resolvedOptions.node.els.map((option) =>
    label(option, resolve, resolvedOptions.depth + 1),
  );
  check(new Set(options).size === options.length);
  const index = (v: unknown): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < options.length;
  if (name === 'CheckboxGroup') {
    check(node.k === 'Arr');
    return {
      ...base,
      options,
      initial: node.els.map((item) => number(item)),
      accepts: (v): v is number[] =>
        Array.isArray(v) &&
        v.length <= options.length &&
        v.every(index) &&
        new Set(v).size === v.length,
    };
  }
  return { ...base, options, initial: number(node), accepts: index };
}

const functions = new Set([
  'Ceil',
  'Round',
  'Floor',
  'Abs',
  'Count',
  'Sum',
  'Avg',
  'Min',
  'Max',
  'First',
  'Last',
  'Filter',
  'Sort',
  ...cardExtensions.functions.map((fn) => fn.name),
]);
const actions = new Set([
  ...Object.keys(ACTION_STEPS),
  'Action',
  ...cardExtensions.actions.map((action) => action.name),
]);

export const MAX_PROGRAM_SOURCE_LENGTH = 8192;

// Validate edits against the same input limits as standalone programs before
// the SDK merges statements or expands the component tree.
export function programStatements(source: string) {
  check(
    source.length <= MAX_PROGRAM_SOURCE_LENGTH &&
      source.trim() &&
      !source.includes(']]>openui:') &&
      !autoClose(source).wasIncomplete,
  );
  const tokens = tokenize(source);
  check(tokens.length <= 768);
  const statements = split(tokens);
  check(statements.length && statements.length <= 64);
  const ids = new Set<string>();
  let end = 0;
  for (const statement of statements) {
    const { id, start } = statement;
    check(
      start !== undefined &&
        !source.slice(end, start).trim() &&
        !ids.has(id) &&
        /^\$?[a-zA-Z]\w{0,39}$/.test(id) &&
        !(id in Object.prototype),
    );
    ids.add(id);
    end = statement.end ?? source.length;
  }
  check(!source.slice(end).trim());
  return statements;
}

// OpenUI owns syntax and evaluation. Restrict the graph to the native host's
// capabilities before the renderer follows references or evaluates any tools.
export function readProgram(source: string, streaming = false) {
  try {
    const statements = programStatements(source);
    const declarations = new Map<string, ASTNode>();
    for (const { id, start, end, tokens } of statements) {
      const node = parseExpression(tokens);
      // The SDK tolerates trailing garbage after a numeric literal during streaming.
      if (node.k === 'Num') {
        const raw = source
          .slice((start ?? 0) + id.length, end)
          .trim()
          .slice(1)
          .trim()
          .replace(/^\(+|\)+$/g, '');
        check(Number(raw) === node.v);
      }
      declarations.set(id, node);
    }
    const root = declarations.get('root');
    check(root?.k === 'Comp' && root.name === cardRoot);
    type CachedValidation = { cost: number; maxDepth: number };
    const fields = new Map<string, Field>();
    const tableActionRows: (string | null)[][] = [];
    const used = new Set(['root']);
    const active = new Set(['root']);
    const validatedData = new Map<string, CachedValidation>();
    const validatedActions = new Map<string, CachedValidation>();
    const validatedState = new Set<string>();
    const seenTools = new Set<ASTNode>();
    let budget = 768;
    let oneTimeBudget = 0;
    let components = 0;
    let cardTitle = '';

    function resolve(node: ASTNode, depth: number): ResolvedNode {
      const seen = new Set<string>();
      let current = node;
      let currentDepth = depth;
      while (current.k === 'Ref') {
        currentDepth += 1;
        check(
          --budget >= 0 && currentDepth <= 18 && !seen.has(current.n) && !active.has(current.n),
        );
        seen.add(current.n);
        const target = declarations.get(current.n);
        check(target);
        used.add(current.n);
        current = target;
      }
      return { node: current, depth: currentDepth };
    }

    function reference(
      id: string,
      depth: number,
      kind: 'component' | 'data' | 'action',
      iterator?: string,
    ): number {
      if (id === iterator) return depth;
      const target = declarations.get(id);
      if (streaming && !target && kind === 'component') {
        check(/^[a-zA-Z]\w{0,39}$/.test(id) && !(id in Object.prototype));
        return depth;
      }
      check(target && !active.has(id));
      used.add(id);
      const cached =
        kind === 'data'
          ? validatedData.get(id)
          : kind === 'action'
            ? (validatedData.get(id) ?? validatedActions.get(id))
            : undefined;
      if (cached) {
        budget -= cached.cost;
        const reached = depth + 1 + cached.maxDepth;
        check(budget >= 0 && reached <= 18);
        return reached;
      }
      const budgetBefore = budget;
      const oneTimeBefore = oneTimeBudget;
      active.add(id);
      const reached = visit(target, depth + 1, kind, iterator);
      active.delete(id);
      if (!iterator) {
        const entry = {
          cost: budgetBefore - budget - (oneTimeBudget - oneTimeBefore),
          maxDepth: reached - (depth + 1),
        };
        if (kind === 'data') validatedData.set(id, entry);
        else if (kind === 'action') validatedActions.set(id, entry);
      }
      return reached;
    }
    function visit(
      node: ASTNode,
      depth: number,
      kind: 'component' | 'data' | 'action',
      iterator?: string,
    ): number {
      check(--budget >= 0 && depth <= 18);
      if (node.k === 'Ref') return reference(node.n, depth, kind, iterator);
      const data = (child: ASTNode) => visit(child, depth + 1, 'data', iterator);
      if (kind === 'component') {
        if (node.k === 'Null') return depth;
        if (node.k === 'Ternary') {
          return Math.max(
            data(node.cond),
            visit(node.then, depth + 1, kind, iterator),
            visit(node.else, depth + 1, kind, iterator),
          );
        }
        check(node.k === 'Comp');
        const { name, args } = node;
        if (name === 'Each') {
          check(
            !iterator && args.length === 3 && args[1].k === 'Str' && !declarations.has(args[1].v),
          );
          return Math.max(data(args[0]), visit(args[2], depth + 1, kind, label(args[1])));
        }
        const definition = cardDefinitions.get(name);
        check(++components <= 24 && definition);
        const { parameters, required, childrenIndex, props } = definition;
        check(args.length >= required && args.length <= parameters.length);
        const bindField = () => {
          check(!iterator);
          const input = field(name, args, declarations, resolve, depth + 1);
          check(
            input.accepts(input.initial) &&
              !fields.has(input.key) &&
              !(input.label in Object.prototype),
          );
          fields.set(input.key, input);
          used.add(input.key);
        };
        if (name === 'Table') {
          const [headers, rows, options, rowActions] = args;
          if (headers.k === 'Arr') check(headers.els.length >= 2 && headers.els.length <= 4);
          if (rows.k === 'Arr') {
            check(rows.els.length && rows.els.length <= 8);
            if (headers.k === 'Arr') {
              for (const row of rows.els)
                if (row.k === 'Arr') check(row.els.length === headers.els.length);
            }
          }
          let reached = Math.max(data(headers), data(rows), options ? data(options) : depth);
          if (!rowActions) return reached;
          // The button array is positional. A fixed length alone still permits
          // swapping the underlying records when an input changes.
          const source = resolve(rows, depth + 1);
          check(
            source.node.k === 'Arr' &&
              source.node.els.length > 0 &&
              source.node.els.length <= 8 &&
              rowActions.k === 'Arr' &&
              rowActions.els.length === source.node.els.length,
          );
          const identities: (string | null)[] = [];
          for (const [index, slot] of rowActions.els.entries()) {
            const button = resolve(slot, depth + 1).node;
            check(slot.k === 'Null' || (button.k === 'Comp' && button.name === 'Button'));
            reached = Math.max(reached, visit(slot, depth + 1, kind, iterator));
            if (slot.k === 'Null') {
              identities.push(null);
              continue;
            }
            // Only the record identifier is fixed. Prices, statuses and other
            // cells may still depend on form fields or query results.
            const row = resolve(source.node.els[index], source.depth + 1);
            check(row.node.k === 'Arr' && row.node.els.length);
            const id = resolve(row.node.els[0], row.depth + 1).node;
            check(id.k === 'Str' || id.k === 'Num');
            const key = String(id.v).trim();
            check(key && !identities.includes(key));
            identities.push(key);
          }
          if (identities.some(Boolean)) tableActionRows.push(identities);
          return reached;
        }
        if (childrenIndex >= 0) {
          if (name === cardRoot) {
            check(depth === 0);
            if (args[2])
              cardComponents.Card.props.shape.surface.parse(label(args[2], resolve, depth + 1));
            cardTitle =
              args[0].k === 'Str' && args[0].v === '' ? '' : label(args[0], resolve, depth + 1);
          }
          const children = args[childrenIndex];
          if (name === 'ListItem') {
            // The title and details may depend on @Each or on a live measurement.
            // Only the optional trailing views can contain controls or actions.
            const reached = Math.max(data(args[0]), args[1] ? data(args[1]) : depth);
            if (!children) return reached;
          }
          if (name === 'List') {
            const { marker, preview } = cardComponents.List.props.shape;
            if (args[1]) marker.parse(label(args[1], resolve, depth + 1));
            if (args[2]) preview.parse(number(args[2], resolve, depth + 1));
          }
          if (name === 'Row') {
            const { justify, align, gap } = cardComponents.Row.props.shape;
            if (args[1]) justify.parse(label(args[1], resolve, depth + 1));
            if (args[2]) align.parse(label(args[2], resolve, depth + 1));
            if (args[3]) gap.parse(label(args[3], resolve, depth + 1));
          }
          if (name === 'Grid' && args[1])
            cardComponents.Grid.props.shape.layout.parse(label(args[1], resolve, depth + 1));
          if (name === 'Disclosure') label(args[0], resolve, depth + 1);
          if (name === 'Pages') {
            bindField();
            const keys = resolve(args[2], depth + 1).node;
            check(
              keys.k === 'Arr' && children.k === 'Arr' && children.els.length === keys.els.length,
            );
          }
          if (children.k === 'Comp' && children.name === 'Each')
            return visit(children, depth + 1, kind, iterator);
          if (children.k === 'Ref') {
            const refs: string[] = [];
            let current: ASTNode = children;
            while (current.k === 'Ref') {
              check(--budget >= 0 && !refs.includes(current.n) && !active.has(current.n));
              const target = declarations.get(current.n);
              if (streaming && !target)
                return reference(current.n, depth + refs.length, kind, iterator);
              check(target);
              refs.push(current.n);
              check(depth + refs.length <= 18);
              used.add(current.n);
              current = target;
            }
            const nextDepth = depth + refs.length + 1;
            for (const ref of refs) active.add(ref);
            let maxDepth = depth + refs.length;
            if (current.k === 'Arr') {
              check(current.els.length && current.els.length <= 12);
              for (const child of current.els)
                maxDepth = Math.max(maxDepth, visit(child, nextDepth, kind, iterator));
            } else {
              maxDepth = Math.max(maxDepth, visit(current, nextDepth, kind, iterator));
            }
            for (const ref of refs) active.delete(ref);
            return maxDepth;
          }
          check(children.k === 'Arr' && children.els.length && children.els.length <= 12);
          let maxDepth = depth;
          for (const child of children.els)
            maxDepth = Math.max(maxDepth, visit(child, depth + 1, kind, iterator));
          return maxDepth;
        }
        if (name === 'Button') {
          // Outbound messages cannot interpolate a draft hidden by a later step.
          if (!args[1]) label(args[0], resolve, depth + 1);
          let maxDepth = data(args[0]);
          if (args[1]) {
            check(args[1].k === 'Comp' || args[1].k === 'Ref');
            maxDepth = Math.max(maxDepth, visit(args[1], depth + 1, 'action', iterator));
          }
          if (args[2])
            cardComponents.Button.props.shape.variant.parse(label(args[2], resolve, depth + 1));
          if (args[3])
            cardComponents.Button.props.shape.icon.parse(label(args[3], resolve, depth + 1));
          return maxDepth;
        }
        const { shape } = props;
        if (name === 'Icon' && args[0].k === 'Str')
          cardComponents.Icon.props.shape.name.parse(args[0].v);
        if ('tone' in shape && args[1]?.k === 'Str') shape.tone.parse(args[1].v);
        if (name === 'BarChart') {
          const [, labels, values, options] = args;
          if (labels.k === 'Arr' && values.k === 'Arr') {
            check(labels.els.length >= 2 && labels.els.length <= 8);
            const entries = options?.k === 'Obj' ? new Map(options.entries) : undefined;
            const mode = entries?.get('mode');
            const names = entries?.get('names');
            const multi =
              mode?.k === 'Str' ? mode.v === 'grouped' || mode.v === 'stacked' : undefined;
            if (multi || values.els.some((row) => row.k === 'Arr')) {
              check(options && multi !== false && (!entries || names));
              check(values.els.length >= 2 && values.els.length <= 3);
              if (names?.k === 'Arr') check(names.els.length === values.els.length);
              for (const row of values.els) {
                if (row.k === 'Arr') check(row.els.length === labels.els.length);
                else check(row.k !== 'Num' && row.k !== 'Null');
              }
            } else if (
              !options ||
              multi === false ||
              values.els.every((sample) => sample.k === 'Num' || sample.k === 'Null')
            ) {
              check(labels.els.length === values.els.length);
            }
          }
        } else if ('labels' in shape && 'values' in shape) {
          const [labels, values] = args.slice(-2);
          if (labels.k === 'Arr' && values.k === 'Arr')
            check(
              labels.els.length >= 2 &&
                labels.els.length <= (name === 'MetricGroup' ? 4 : 8) &&
                labels.els.length === values.els.length,
            );
        }
        if (name === 'Steps' && args[0].k === 'Arr') {
          check(args[0].els.length && args[0].els.length <= 8);
        }
        if (name === 'Trend' || name === 'Diagram') {
          bindField();
          const keys = resolve(args[2], depth + 1).node;
          check(keys.k === 'Arr');
          if (name === 'Diagram') {
            const details = resolve(args[3], depth + 1).node;
            check(details.k === 'Arr' && details.els.length === keys.els.length);
            return Math.max(data(args[3]), args[4] ? data(args[4]) : depth);
          }
          const names = resolve(args[3], depth + 1);
          const series = resolve(args[4], depth + 1);
          check(
            names.node.k === 'Arr' &&
              names.node.els.length >= 1 &&
              names.node.els.length <= 3 &&
              series.node.k === 'Arr' &&
              series.node.els.length === names.node.els.length,
          );
          const titles = names.node.els.map((item) => label(item, resolve, names.depth + 1));
          check(
            titles.every((title) => title.length <= 64) && new Set(titles).size === titles.length,
          );
          // Only literal observation vectors get the 31-sample allowance. General
          // expressions, form options and Query keep their original limits.
          let reached = Math.max(names.depth, series.depth, args[5] ? data(args[5]) : depth);
          for (const values of series.node.els) {
            const vector = resolve(values, series.depth + 1);
            check(vector.node.k === 'Arr' && vector.node.els.length === keys.els.length);
            for (const item of vector.node.els)
              reached = Math.max(reached, visit(item, vector.depth + 1, 'data', iterator));
          }
          return reached;
        }
        // A displayed value can depend on a field without owning that binding.
        if (!('value' in shape && isReactiveSchema(shape.value))) {
          return args.reduce((maxDepth, arg) => Math.max(maxDepth, data(arg)), depth);
        }
        bindField();
        return depth;
      }
      if (node.k === 'Comp' && (node.name === 'Query' || node.name === 'Mutation')) {
        const firstVisit = !seenTools.has(node);
        seenTools.add(node);
        const [tool, params, defaults, interval] = node.args;
        check(seenTools.size <= 8 && tool.k === 'Str' && params.k === 'Obj');
        let maxDepth = depth;
        const beforeTool = budget;
        const beforeToolOneTime = oneTimeBudget;
        if (node.name === 'Query') {
          check(tool.v === 'usage' && defaults?.k === 'Obj' && node.args.length <= 4);
          if (interval) {
            const resolved = resolve(interval, depth + 1);
            check(number(resolved.node) >= 30);
            maxDepth = Math.max(maxDepth, resolved.depth);
          }
          maxDepth = Math.max(maxDepth, data(defaults));
        } else check(tool.v === 'copyText' && node.args.length === 2);
        maxDepth = Math.max(maxDepth, data(params));
        // Query and Mutation compile to O(1) RuntimeRef handles in @openuidev/lang-core;
        // their params/defaults are evaluated once by the tool store rather than re-expanded
        // on every consumer reference.
        if (firstVisit && !iterator) {
          oneTimeBudget += beforeTool - budget - (oneTimeBudget - beforeToolOneTime);
        }
        return maxDepth;
      }
      let maxDepth = depth;
      // Only these two argument positions can read a month of observations.
      // This must not expand @Each, form controls, query arguments or unrelated arrays.
      const samples = new Set<ASTNode>();
      walkAST(node, (child) => {
        check(--budget >= 0);
        switch (child.k) {
          case 'Ref':
            if (samples.has(child)) {
              const vector = resolve(child, depth);
              check(vector.node.k === 'Arr' && vector.node.els.length <= 31);
              for (const item of vector.node.els)
                maxDepth = Math.max(maxDepth, visit(item, vector.depth + 1, 'data', iterator));
              return;
            }
            maxDepth = Math.max(maxDepth, reference(child.n, depth, kind, iterator));
            return;
          case 'StateRef': {
            const initial = declarations.get(child.n);
            check(initial);
            if (!validatedState.has(child.n)) {
              const beforeState = budget;
              walkAST(initial, (n) => {
                check(--budget >= 0 && ['Num', 'Bool', 'Str', 'Arr', 'Obj', 'Null'].includes(n.k));
                if (n.k === 'Arr') check(n.els.length <= 12);
                if (n.k === 'Obj') check(n.entries.every(([k]) => !(k in Object.prototype)));
              });
              oneTimeBudget += beforeState - budget;
              validatedState.add(child.n);
            }
            used.add(child.n);
            return;
          }
          case 'Num':
            return check(Number.isFinite(child.v));
          case 'Str':
            return check(child.v.length <= 512);
          case 'Member':
            return check(child.obj.k !== 'Num' && !(child.field in Object.prototype));
          case 'Obj':
            return check(child.entries.every(([key]) => !(key in Object.prototype)));
          case 'Arr':
            return check(child.els.length <= (samples.has(child) ? 31 : 12));
          case 'BinOp':
            return check(child.left.k !== 'Null' && child.right.k !== 'Null');
          case 'Comp':
            if (child.name === 'ToAssistant') label(child.args[0], resolve, depth + 1);
            if (child.name === 'At') {
              check(child.args.length === 3);
              const [keys, values] = child.args;
              const ids = resolve(keys, depth);
              const row = resolve(values, depth);
              check(
                ids.node.k === 'Arr' &&
                  row.node.k === 'Arr' &&
                  row.node.els.length === ids.node.els.length,
              );
              const names = ids.node.els.map((item) => label(item, resolve, ids.depth + 1));
              check(new Set(names).size === names.length);
              samples.add(keys);
              samples.add(values);
            }
            return check(
              functions.has(child.name) || (kind === 'action' && actions.has(child.name)),
            );
          case 'Assign':
          case 'Ph':
            return check(false);
        }
      });
      return maxDepth;
    }
    visit(root, 0, 'component');
    check(new Set(Array.from(fields.values(), (f) => f.label)).size === fields.size);
    // mergeStatements keeps $ declarations when an edit removes their last view.
    // Never forward unused state to the renderer or to the next action payload.
    if (!streaming) check(statements.every(({ id }) => used.has(id) || id.startsWith('$')));
    const response =
      used.size === declarations.size
        ? source
        : statements
            .filter(({ id }) => used.has(id))
            .map(({ start, end }) => source.slice(start, end).trimEnd() + '\n')
            .join('');
    return {
      ids: used,
      title: cardTitle,
      fields: [...fields.values()],
      tableActionRows,
      response,
    };
  } catch {
    return null;
  }
}
