import { type ASTNode, autoClose, parseExpression, split, tokenize } from '@openuidev/lang-core';

import { generativeUI } from '@/shared/data/types/generativeUI';

export type FieldValue = number | boolean | number[];
export type Field = {
  label: string;
  key: string;
  initial: FieldValue;
  options?: string[];
  accepts: (value: unknown) => value is FieldValue;
};

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Unsupported OpenUI program');
}

function label(node: ASTNode) {
  check(
    node.k === 'Str' && node.v.trim() && node.v.length <= 120 && !/[\u0000-\u001f]/u.test(node.v),
  );
  return node.v;
}

function number(node: ASTNode) {
  check(node.k === 'Num' && Number.isInteger(node.v) && node.v >= 0 && node.v <= 1_000_000);
  return node.v;
}

function field(name: string, args: ASTNode[], declarations: Map<string, ASTNode>): Field {
  const [title, binding, lower, upper] = args;
  check(binding.k === 'StateRef');
  const key = binding.n;
  const node = declarations.get(key);
  check(node);
  const base = { key, label: label(title) };
  if (name === 'Switch') {
    check(node.k === 'Bool');
    return { ...base, initial: node.v, accepts: (v): v is boolean => typeof v === 'boolean' };
  }
  if (name === 'Slider' || name === 'Input') {
    const min = number(lower);
    const max = number(upper);
    check(min < max);
    return {
      ...base,
      initial: number(node),
      accepts: (v): v is number =>
        typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max,
    };
  }
  check(lower.k === 'Arr' && lower.els.length >= 2 && lower.els.length <= 8);
  const options = lower.els.map(label);
  check(new Set(options).size === options.length);
  const index = (v: unknown): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < options.length;
  if (name === 'CheckboxGroup') {
    check(node.k === 'Arr');
    return {
      ...base,
      options,
      initial: node.els.map(number),
      accepts: (v): v is number[] =>
        Array.isArray(v) &&
        v.length <= options.length &&
        v.every(index) &&
        new Set(v).size === v.length,
    };
  }
  return { ...base, options, initial: number(node), accepts: index };
}

const arithmetic = ['+', '-', '*', '/', '%'];
const comparison = ['==', '!=', '<', '>', '<=', '>='];

// The streaming parser skips unknown characters and accepts an expression prefix.
// Check the original text for skipped operators and adjacent or trailing operands.
function checkExpression(source: string) {
  const tokens = source.match(
    /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|@?[A-Z]\w*\s*\(|[$@]?[A-Za-z]\w*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[=!<>]=|\S/g,
  );
  check(tokens && tokens.shift() === '=');
  const groups: string[] = [];
  let needsValue = true;
  for (const [index, token] of tokens.entries()) {
    if (needsValue) {
      if (token === '-') continue;
      if (token === '[' || token.endsWith('(')) {
        groups.push(token);
        continue;
      }
      if (token === ']' && tokens[index - 1] === '[') groups.pop();
      else check(/^["'$a-zA-Z0-9]/.test(token));
      needsValue = false;
    } else if (token === ')' || token === ']') {
      const opener = groups.pop();
      check(token === ']' ? opener === '[' : opener?.endsWith('('));
    } else {
      if (token === '?') groups.push('?');
      else if (token === ':') check(groups.pop() === '?');
      else if (token === ',')
        check(groups.length && groups.at(-1) !== '(' && groups.at(-1) !== '?');
      else check(arithmetic.includes(token) || comparison.includes(token));
      needsValue = true;
    }
  }
  check(!needsValue && !groups.length);
}

// Walk references before the renderer expands them. Count repeated references against the
// same budget so a small cyclic or exponentially branching program cannot grow unbounded.
export function readProgram(source: string) {
  try {
    if (
      !source.trim() ||
      source.length > 8192 ||
      source.includes(']]>openui:') ||
      autoClose(source).wasIncomplete
    )
      return null;
    const tokens = tokenize(source);
    check(tokens.length <= 768);
    const statements = split(tokens);
    check(statements.length <= 64 && statements[0]?.id === 'root');
    const declarations = new Map<string, ASTNode>();
    let end = 0;
    for (const statement of statements) {
      const { id, start, tokens } = statement;
      check(
        start !== undefined &&
          !source.slice(end, start).trim() &&
          !declarations.has(id) &&
          /^\$?[a-zA-Z]\w{0,39}$/.test(id) &&
          !(id in Object.prototype),
      );
      end = statement.end ?? source.length;
      checkExpression(source.slice(start + id.length, end));
      declarations.set(id, parseExpression(tokens));
    }
    check(!source.slice(end).trim());
    const root = declarations.get('root');
    check(root?.k === 'Comp' && root.name === 'Card');
    const fields = new Map<string, Field>();
    const used = new Set(['root']);
    let budget = 384;
    let components = 0;
    function visit(
      node: ASTNode,
      depth: number,
      expected: 'component' | 'number' | 'value' | 'condition',
    ): void {
      check(--budget >= 0 && depth <= 18);
      const next = (child: ASTNode, kind: typeof expected) => visit(child, depth + 1, kind);
      if (node.k === 'Ref') {
        const target = declarations.get(node.n);
        check(target);
        used.add(node.n);
        return next(target, expected);
      }
      if (expected === 'component') {
        check(node.k === 'Comp' && ++components <= 24 && Object.hasOwn(generativeUI, node.name));
        const { name, args } = node;
        check(args.length === generativeUI[name as keyof typeof generativeUI].length);
        if (name === 'Row' || name === 'Stack' || name === 'Card') {
          if (name === 'Card') check(depth === 0 && label(args[0]));
          const children = args[args.length - 1];
          check(children.k === 'Arr' && children.els.length > 0 && children.els.length <= 12);
          for (const child of children.els) next(child, 'component');
        } else if (name === 'Metric') {
          label(args[0]);
          next(args[1], 'value');
        } else if (name === 'BarChart' || name === 'LineChart') {
          label(args[0]);
          const [, labels, values] = args;
          check(
            labels.k === 'Arr' &&
              values.k === 'Arr' &&
              values.els.length === labels.els.length &&
              labels.els.length >= 2 &&
              labels.els.length <= 8,
          );
          labels.els.forEach(label);
          for (const item of values.els) next(item, 'number');
        } else if (name === 'Text' || name === 'Badge') {
          next(args[0], 'value');
        } else {
          const input = field(name, args, declarations);
          check(input.accepts(input.initial) && !fields.has(input.key));
          fields.set(input.key, input);
          used.add(input.key);
        }
        return;
      }
      switch (node.k) {
        case 'Num':
          return check(Number.isFinite(node.v));
        case 'Str':
          return check(expected === 'value' && node.v.length <= 512);
        case 'StateRef': {
          const value = declarations.get(node.n);
          return check(value?.k === 'Num' || (expected === 'condition' && value?.k === 'Bool'));
        }
        case 'Comp':
          check(['Ceil', 'Round', 'Floor', 'Abs'].includes(node.name) && node.args.length === 1);
          return next(node.args[0], 'number');
        case 'Ternary':
          next(node.cond, 'condition');
          next(node.then, expected);
          return next(node.else, expected);
        case 'UnaryOp':
          check(node.op === '-');
          return next(node.operand, 'number');
        case 'BinOp':
          check(
            arithmetic.includes(node.op) ||
              (expected === 'condition' && comparison.includes(node.op)),
          );
          next(node.left, 'number');
          return next(node.right, 'number');
        default:
          check(false);
      }
    }
    visit(root, 0, 'component');
    check(
      used.size === declarations.size &&
        new Set(Array.from(fields.values(), (f) => f.label)).size === fields.size,
    );
    return { title: label(root.args[0]), fields: [...fields.values()] };
  } catch {
    return null;
  }
}
