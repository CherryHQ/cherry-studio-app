import * as z from 'zod';

import { FileOperationError } from '../../errors';
import { type TextSource, visitLines } from '../../ranges';
import { decodeManagedUtf8 } from '../../text';

const column = z.string().min(1).max(128);
export const querySchema = z.strictObject({
  select: z.array(column).min(1).max(32).optional(),
  where: z
    .strictObject({
      column,
      op: z.enum(['eq', 'ne', 'contains', 'gt', 'lt', 'gte', 'lte']),
      value: z.string().max(256),
    })
    .optional(),
  group_by: column.optional(),
  aggregate: z.enum(['count', 'sum', 'average', 'rate']).optional(),
  column: column.optional(),
  equals: z.string().max(256).optional(),
  order_by: column.optional(),
  descending: z.boolean().optional(),
  limit: z.int().min(1).max(100).optional(),
});
type Query = z.infer<typeof querySchema>;
export type Cell = string | number | boolean | null;
export type DataRow = Record<string, Cell>;
function fail(message: string): never {
  throw new FileOperationError(message);
}
function scalar(value: unknown): Cell {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return value;
  return fail('Expected flat rows with scalar cells.');
}

function numeric(value: Cell) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return fail('Expected finite numeric values in every selected row.');
}

function safeNumber(value: number, key: string) {
  if (Number.isInteger(value) && !Number.isSafeInteger(value))
    fail(
      `Column "${key}" exceeds safe integer precision. Use text for IDs or smaller values for arithmetic.`,
    );
  return value;
}

// Only text still has the original digits. Keep bigint local to comparisons.
function comparisonKey(value: Cell, key: string, mode: 'sort' | 'filter') {
  const n = mode === 'sort' ? Number(value) : numeric(value);
  if (
    typeof value === 'string' &&
    Math.abs(n) > Number.MAX_SAFE_INTEGER &&
    /^[+-]?\d+$/.test(value.trim())
  ) {
    if (!Number.isFinite(n)) fail(`Integer in column "${key}" is too large to compare.`);
    return BigInt(value);
  }
  return Number.isFinite(n) ? safeNumber(n, key) : undefined;
}

function compare(a: Cell, b: Cell, key: string, mode: 'sort' | 'filter') {
  const x = comparisonKey(a, key, mode);
  const y = comparisonKey(b, key, mode);
  if (x === undefined || y === undefined) return String(a).localeCompare(String(b));
  return x < y ? -1 : x > y ? 1 : 0;
}

function rawCell(row: DataRow, key: string): Cell {
  if (!Object.hasOwn(row, key)) return fail(`Unknown column: ${key}`);
  return row[key]!;
}
function get(row: DataRow, key: string): Cell {
  const value = rawCell(row, key);
  return typeof value === 'number' ? safeNumber(value, key) : value;
}
function passes(row: DataRow, filter: NonNullable<Query['where']>) {
  const a = get(row, filter.column);
  const b = filter.value;
  switch (filter.op) {
    case 'eq':
      return String(a) === b;
    case 'ne':
      return String(a) !== b;
    case 'contains':
      return String(a).includes(b);
    case 'gt':
      return compare(a, b, filter.column, 'filter') > 0;
    case 'lt':
      return compare(a, b, filter.column, 'filter') < 0;
    case 'gte':
      return compare(a, b, filter.column, 'filter') >= 0;
    case 'lte':
      return compare(a, b, filter.column, 'filter') <= 0;
  }
}

/** Retain only the selected top rows or group accumulators. Never return a partial aggregate. */
export function tableQuery(options: Query) {
  const { where, select, aggregate, group_by, column, equals, order_by, limit = 20 } = options;
  if (
    (group_by && !aggregate) ||
    (aggregate && select) ||
    (aggregate && aggregate !== 'count' && !column) ||
    (aggregate === 'rate' && equals === undefined)
  )
    fail(
      'Use group_by with an aggregate, column for sum/average/rate and equals for rate. select is for raw rows.',
    );
  let scanned = 0;
  let matched = 0;
  const groups = new Map<Cell, { count: number; sum: number; correction: number }>();
  const rows: DataRow[] = [];
  const columns = new Set<string>();
  function keep(row: DataRow) {
    if (!order_by && rows.length === limit) return;
    if (JSON.stringify(row).length > 16000) fail('Row too wide. Select fewer columns.');
    if (!order_by) {
      rows.push(row);
      return;
    }
    const value = get(row, order_by);
    let left = 0;
    let right = rows.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      const other = rows[mid]![order_by]!;
      const less = compare(value, other, order_by, 'sort');
      if ((options.descending ? -less : less) < 0) right = mid;
      else left = mid + 1;
    }
    if (left < limit) rows.splice(left, 0, row);
    if (rows.length > limit) rows.pop();
  }
  function add(row: DataRow) {
    scanned++;
    if (scanned === 1) for (const name of Object.keys(row)) columns.add(columnName(name));
    if (where && !passes(row, where)) return;
    matched++;
    if (!aggregate) {
      if (!order_by && rows.length >= limit) return;
      keep(select ? Object.fromEntries(select.map((key) => [key, rawCell(row, key)])) : row);
      return;
    }
    const group = group_by ? get(row, group_by) : null;
    if (typeof group === 'string' && group.length > 256) fail('Group key exceeds 256 characters.');
    let state = groups.get(group);
    if (!state) {
      if (groups.size >= 10000) fail('More than 10,000 groups. Narrow the filter.');
      state = { count: 0, sum: 0, correction: 0 };
      groups.set(group, state);
    }
    state.count++;
    if (aggregate === 'count') return;
    const cell = get(row, column!);
    const n =
      aggregate === 'rate' ? Number(String(cell) === equals) : safeNumber(numeric(cell), column!);
    const corrected = n - state.correction;
    const next = state.sum + corrected;
    state.correction = next - state.sum - corrected;
    if (!Number.isFinite(next)) fail('Numeric overflow.');
    state.sum = safeNumber(next, column!);
  }
  function finish() {
    // Validate display-only cells after ranking, once the returned rows are known.
    if (!aggregate) {
      for (const row of rows) {
        for (const key of Object.keys(row)) get(row, key);
      }
    }
    if (aggregate)
      for (const [group, { count, sum }] of groups) {
        const value = aggregate === 'count' ? count : aggregate === 'sum' ? sum : sum / count;
        keep({ group, count, value });
      }
    const result = {
      scanned,
      matched,
      columns: [...columns],
      rows,
      total: aggregate ? groups.size : matched,
    };
    if (JSON.stringify(result).length > 48000)
      fail('Result too large. Lower limit or select fewer columns.');
    return result;
  }
  // Aggregate queries consume rows synchronously. Sorted raw results can retain them.
  const projection = aggregate ? [group_by, column, where?.column] : undefined;
  return { add, finish, emit: rowReader(add, projection) };
}

function columnName(name: string) {
  if (!name.trim() || name.length > 128) fail('Expected named columns of at most 128 characters.');
  return name;
}
export function rowReader(
  add: (row: DataRow) => void,
  projection?: readonly (string | undefined)[],
) {
  const scratch: DataRow | undefined = projection ? Object.create(null) : undefined;
  let header: (string | undefined)[] | undefined;
  return (cells: Cell[]) => {
    if (cells.length > 256) fail('More than 256 columns.');
    if (!header) {
      const names = cells.map((cell) => columnName(String(cell ?? '')));
      if (new Set(names).size !== names.length) fail('Duplicate header.');
      header = names;
      if (scratch && projection) {
        // Keep the full schema in the result, including columns outside the aggregate.
        for (const name of names) scratch[name] = null;
        header = names.map((name) => (projection.includes(name) ? name : undefined));
      }
      return;
    }
    if (header.length !== cells.length) fail('Row length differs from header.');
    const row: DataRow = scratch ?? Object.create(null);
    for (let i = 0; i < header.length; i++) {
      const name = header[i];
      if (name) row[name] = cells[i]!;
    }
    add(row);
  };
}

export function checkedRow(input: unknown): DataRow {
  if (!input || Array.isArray(input) || typeof input !== 'object')
    return fail('Expected an object row.');
  const entries = Object.entries(input);
  if (entries.length > 256) fail('More than 256 columns.');
  return Object.fromEntries(entries.map(([key, value]) => [columnName(key), scalar(value)]));
}

export async function readTable(
  source: TextSource,
  format: 'json' | 'jsonl' | 'csv' | 'tsv',
  signal: AbortSignal,
  { add, emit }: ReturnType<typeof tableQuery>,
) {
  if (format === 'json') {
    if (source.size > 5 * 1024 * 1024) fail('JSON exceeds 5 MiB. Use JSONL for larger datasets.');
    const rows: unknown = JSON.parse(
      decodeManagedUtf8(source.read(0, source.size), source.size).text,
    );
    if (!Array.isArray(rows)) fail('Expected a JSON array.');
    for (const row of rows) add(checkedRow(row));
    return;
  }
  const separator = format === 'csv' ? ',' : '\t';
  let fields: string[] = [];
  let value = '';
  let quoted = false;
  let length = 0;
  await visitLines(source, signal, (line) => {
    if (!quoted && !line) return;
    if (format === 'jsonl') {
      add(checkedRow(JSON.parse(line)));
      return;
    }
    if (!quoted && !line.includes('"')) {
      const parts = line.split(separator, 257);
      emit(parts);
      return;
    }
    length += line.length + 1;
    if (length > 1024 * 1024) fail('CSV record exceeds 1 MiB.');
    let start = 0;
    for (let i = 0; i <= line.length; i++) {
      if (quoted) {
        i = line.indexOf('"', i);
        if (i === -1) break;
        value += line.slice(start, i);
        if (line[i + 1] === '"') {
          value += '"';
          start = ++i + 1;
          continue;
        }
        if (i + 1 < line.length && line[i + 1] !== separator) fail('Invalid quoted CSV field.');
        quoted = false;
        start = i + 1;
      } else if (line[i] === '"') {
        if (i !== start) fail('Invalid CSV quote.');
        quoted = true;
        start = i + 1;
      } else if (line[i] === separator || i === line.length) {
        fields.push(value + line.slice(start, i));
        value = '';
        start = i + 1;
        if (fields.length > 256) fail('More than 256 columns.');
      }
    }
    if (quoted) {
      value += line.slice(start) + '\n';
      return;
    }
    emit(fields);
    fields = [];
    length = 0;
  });
  if (quoted) fail('Unterminated CSV quote.');
}
