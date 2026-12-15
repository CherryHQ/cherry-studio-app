import {
  ACTION_STEPS,
  type ASTNode,
  autoClose,
  parseExpression,
  split,
  tokenize,
  walkAST,
} from '@openuidev/lang-core';

import {
  cardComponents,
  cardExtensions,
  type GenerativeComponent,
} from '@/shared/data/types/generativeUI';

export type FieldValue = number | boolean | number[] | string;
export type Field = {
  label: string;
  key: string;
  initial: FieldValue;
  options?: string[];
  accepts: (value: unknown) => value is FieldValue;
};

type Resolver = (node: ASTNode) => ASTNode;
const identity: Resolver = (node) => node;

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Unsupported OpenUI program');
}

function label(node: ASTNode, resolve: Resolver = identity) {
  const resolved = resolve(node);
  check(
    resolved.k === 'Str' &&
      resolved.v.trim() &&
      resolved.v.length <= 120 &&
      !/[\u0000-\u001f]/u.test(resolved.v),
  );
  return resolved.v;
}

function number(node: ASTNode, resolve: Resolver = identity) {
  const resolved = resolve(node);
  check(
    resolved.k === 'Num' &&
      Number.isInteger(resolved.v) &&
      resolved.v >= 0 &&
      resolved.v <= 1_000_000,
  );
  return resolved.v;
}

function field(
  name: string,
  args: ASTNode[],
  declarations: Map<string, ASTNode>,
  resolve: Resolver,
): Field {
  const [title, binding, lower, upper] = args;
  check(binding.k === 'StateRef');
  const key = binding.n;
  const node = declarations.get(key);
  check(node);
  const base = { key, label: label(title, resolve) };
  if (name === 'TextField') {
    check(node.k === 'Str' && node.v.length <= 512);
    if (lower) {
      const resolved = resolve(lower);
      check(resolved.k === 'Obj');
      const rules = Object.fromEntries(
        resolved.entries.map(([key, arg]) => {
          const entry = resolve(arg);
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
  if (name === 'Slider' || name === 'Input') {
    const min = number(lower, resolve);
    const max = number(upper, resolve);
    check(min < max);
    return {
      ...base,
      initial: number(node),
      accepts: (v): v is number =>
        typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max,
    };
  }
  const resolvedOptions = resolve(lower);
  check(
    resolvedOptions.k === 'Arr' &&
      resolvedOptions.els.length >= 2 &&
      resolvedOptions.els.length <= 8,
  );
  const options = resolvedOptions.els.map((option) => label(option, resolve));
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

// Validate edits against the same input limits as standalone programs before
// the SDK merges statements or expands the component tree.
export function programStatements(source: string) {
  check(
    source.length <= 8192 &&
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
    check(root?.k === 'Comp' && root.name === 'Card');
    const fields = new Map<string, Field>();
    const used = new Set(['root']);
    const active = new Set(['root']);
    const validatedData = new Set<string>();
    const validatedActions = new Set<string>();
    const validatedState = new Set<string>();
    const seenTools = new Set<ASTNode>();
    let budget = 384;
    let components = 0;
    let hasContinuation = false;

    function resolve(node: ASTNode): ASTNode {
      const seen = new Set<string>();
      let current = node;
      while (current.k === 'Ref') {
        check(!seen.has(current.n) && !active.has(current.n));
        seen.add(current.n);
        const target = declarations.get(current.n);
        check(target);
        used.add(current.n);
        current = target;
      }
      return current;
    }

    function reference(
      id: string,
      depth: number,
      kind: 'component' | 'data' | 'action',
      iterator?: string,
    ) {
      if (id === iterator) return;
      const target = declarations.get(id);
      if (streaming && !target && kind === 'component') {
        check(/^[a-zA-Z]\w{0,39}$/.test(id) && !(id in Object.prototype));
        return;
      }
      check(target && !active.has(id));
      used.add(id);
      if (
        (kind === 'data' && validatedData.has(id)) ||
        (kind === 'action' && (validatedData.has(id) || validatedActions.has(id)))
      ) {
        return;
      }
      active.add(id);
      visit(target, depth + 1, kind, iterator);
      active.delete(id);
      if (!iterator) {
        if (kind === 'data') validatedData.add(id);
        else if (kind === 'action') validatedActions.add(id);
      }
    }
    function visit(
      node: ASTNode,
      depth: number,
      kind: 'component' | 'data' | 'action',
      iterator?: string,
    ): void {
      check(--budget >= 0 && depth <= 18);
      if (node.k === 'Ref') return reference(node.n, depth, kind, iterator);
      const data = (child: ASTNode) => visit(child, depth + 1, 'data', iterator);
      if (kind === 'component') {
        if (node.k === 'Null') return;
        if (node.k === 'Ternary') {
          data(node.cond);
          visit(node.then, depth + 1, kind, iterator);
          return visit(node.else, depth + 1, kind, iterator);
        }
        check(node.k === 'Comp');
        const { name, args } = node;
        if (name === 'Each') {
          check(
            !iterator && args.length === 3 && args[1].k === 'Str' && !declarations.has(args[1].v),
          );
          data(args[0]);
          return visit(args[2], depth + 1, kind, label(args[1]));
        }
        check(++components <= 24 && Object.hasOwn(cardComponents, name));
        const shape = cardComponents[name as GenerativeComponent].props.shape;
        const props = Object.values(shape);
        check(args.length <= props.length && props.slice(args.length).every((p) => p.isOptional()));
        if (name === 'Card' || name === 'Row' || name === 'Stack') {
          if (name === 'Card') check(depth === 0 && label(args[0], resolve));
          const children = args[args.length - 1];
          if (children.k === 'Comp' && children.name === 'Each')
            return visit(children, depth + 1, kind, iterator);
          if (children.k === 'Ref') {
            const refs: string[] = [];
            let current: ASTNode = children;
            while (current.k === 'Ref') {
              check(!refs.includes(current.n) && !active.has(current.n));
              const target = declarations.get(current.n);
              if (streaming && !target) return reference(current.n, depth, kind, iterator);
              check(target);
              refs.push(current.n);
              used.add(current.n);
              current = target;
            }
            if (current.k === 'Arr') {
              check(current.els.length && current.els.length <= 12);
              for (const ref of refs) active.add(ref);
              for (const child of current.els) visit(child, depth + 1, kind, iterator);
              for (const ref of refs) active.delete(ref);
              return;
            }
            return visit(children, depth + 1, kind, iterator);
          }
          check(children.k === 'Arr' && children.els.length && children.els.length <= 12);
          for (const child of children.els) visit(child, depth + 1, kind, iterator);
        } else if (name === 'Button') {
          data(args[0]);
          if (!args[1]) hasContinuation = true;
          else {
            check(args[1].k === 'Comp' || args[1].k === 'Ref');
            visit(args[1], depth + 1, 'action', iterator);
          }
          if (args[2]) cardComponents.Button.props.shape.variant.parse(label(args[2], resolve));
        } else if (name === 'BarChart' || name === 'LineChart') {
          const [, labels, values] = args;
          if (labels.k === 'Arr' && values.k === 'Arr')
            check(
              labels.els.length >= 2 &&
                labels.els.length <= 8 &&
                labels.els.length === values.els.length,
            );
          args.forEach(data);
        } else if (name === 'Metric' || name === 'Text' || name === 'Badge') args.forEach(data);
        else {
          check(!iterator);
          const input = field(name, args, declarations, resolve);
          check(
            input.accepts(input.initial) &&
              !fields.has(input.key) &&
              !(input.label in Object.prototype),
          );
          fields.set(input.key, input);
          used.add(input.key);
        }
        return;
      }
      if (node.k === 'Comp' && (node.name === 'Query' || node.name === 'Mutation')) {
        if (seenTools.has(node)) return;
        seenTools.add(node);
        const [tool, params, defaults, interval] = node.args;
        check(seenTools.size <= 8 && tool.k === 'Str' && params.k === 'Obj');
        if (node.name === 'Query') {
          check(tool.v === 'usage' && defaults?.k === 'Obj' && node.args.length <= 4);
          if (interval) check(number(interval, resolve) >= 30);
          data(defaults);
        } else check(tool.v === 'copyText' && node.args.length === 2);
        data(params);
        return;
      }
      walkAST(node, (child) => {
        check(--budget >= 0);
        switch (child.k) {
          case 'Ref':
            return reference(child.n, depth, kind, iterator);
          case 'StateRef': {
            const initial = declarations.get(child.n);
            check(initial);
            if (!validatedState.has(child.n)) {
              walkAST(initial, (n) => {
                check(--budget >= 0 && ['Num', 'Bool', 'Str', 'Arr', 'Obj', 'Null'].includes(n.k));
                if (n.k === 'Arr') check(n.els.length <= 12);
                if (n.k === 'Obj') check(n.entries.every(([k]) => !(k in Object.prototype)));
              });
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
            return check(child.els.length <= 12);
          case 'BinOp':
            return check(child.left.k !== 'Null' && child.right.k !== 'Null');
          case 'Comp':
            if (child.name === 'ToAssistant') hasContinuation = true;
            return check(
              functions.has(child.name) || (kind === 'action' && actions.has(child.name)),
            );
          case 'Assign':
          case 'Ph':
            return check(false);
        }
      });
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
      title: label(root.args[0], resolve),
      fields: [...fields.values()],
      response,
      hasContinuation,
    };
  } catch {
    return null;
  }
}
