import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import * as z from 'zod';

import type { Database } from '@/backend/data/db/DbService';
import { createOrderedUuid, miniAppRecordTable as rows } from '@/backend/data/db/schemas';
import { MINI_APP_LIMITS, MiniAppError } from '@/shared/miniApp';

const field = z.string().regex(/^[\p{L}_][\p{L}\p{N}_-]{0,63}$/u);
const scope = { collection: field };
const filters = {
  ...scope,
  where: z.record(field, z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
};
const filterSchema = z.strictObject(filters);
const querySchema = z.strictObject({
  ...filters,
  orderBy: z.strictObject({ field, direction: z.enum(['asc', 'desc']) }).optional(),
  limit: z.number().int().positive().max(500).default(50),
  offset: z.number().int().nonnegative().default(0),
});
const aggregateSchema = z.strictObject({
  ...filters,
  op: z.enum(['sum', 'avg', 'min', 'max']),
  field,
});
const data = z.record(z.string(), z.json());
const change = z.discriminatedUnion('op', [
  z.strictObject({ ...scope, op: z.literal('insert'), data }),
  z.strictObject({ ...scope, op: z.literal('update'), id: z.uuid(), data }),
  z.strictObject({ ...scope, op: z.literal('delete'), id: z.uuid() }),
]);

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new MiniAppError('InvalidArgument', 'Invalid database request.');
  return result.data;
}

function column(key: string) {
  return sql`json_extract(${rows.data}, ${'$.' + key})`;
}
function match(appId: string, { collection, where }: z.infer<typeof filterSchema>) {
  const parts: SQL[] = [eq(rows.appId, appId), eq(rows.collection, collection)];
  for (const [key, value] of Object.entries(where ?? {})) {
    const kind = sql`json_type(${rows.data},${'$.' + key})`;
    if (value === null || typeof value === 'boolean') parts.push(sql`${kind} = ${String(value)}`);
    else
      parts.push(
        sql`${typeof value === 'string' ? sql`${kind} = 'text'` : sql`${kind} in ('integer','real')`} and ${column(key)} = ${value}`,
      );
  }
  return and(...parts);
}

export async function readRecords(db: Database, appId: string, method: string, params: unknown) {
  if (method === 'db.count') {
    const input = parse(filterSchema, params);
    const [row] = await db
      .select({ count: sql<number>`count(*)` })
      .from(rows)
      .where(match(appId, input));
    return row!.count;
  }
  if (method === 'db.aggregate') {
    const input = parse(aggregateSchema, params);
    const value = column(input.field);
    const expr = {
      sum: sql`sum(${value})`,
      avg: sql`avg(${value})`,
      min: sql`min(${value})`,
      max: sql`max(${value})`,
    }[input.op];
    const [row] = await db
      .select({ value: expr })
      .from(rows)
      .where(
        and(
          match(appId, input),
          sql`json_type(${rows.data},${'$.' + input.field}) in ('integer','real')`,
        ),
      );
    return row!.value;
  }
  const input = parse(querySchema, params);
  const sort = input.orderBy;
  const order = sort
    ? (sort.direction === 'desc' ? desc : asc)(column(sort.field))
    : asc(rows.createdAt);
  return db
    .select({ id: rows.id, data: rows.data, createdAt: rows.createdAt, updatedAt: rows.updatedAt })
    .from(rows)
    .where(match(appId, input))
    .orderBy(order, asc(rows.id))
    .limit(input.limit)
    .offset(input.offset);
}

export async function recordUsage(db: Database, appId: string) {
  const [result] = await db
    .select({
      count: sql<number>`count(*)`,
      bytes: sql<number>`coalesce(sum(length(cast(${rows.data} as blob))),0)`,
    })
    .from(rows)
    .where(eq(rows.appId, appId));
  return result!;
}

export async function writeRecords(db: Database, appId: string, method: string, params: unknown) {
  const batch = method === 'db.batch';
  const changes = batch
    ? parse(z.strictObject({ changes: z.array(change).min(1).max(500) }), params).changes
    : [parse(change, { ...(params as object), op: method.slice(3) })];
  const ids: string[] = [];
  for (const item of changes) {
    const { collection } = item;

    if (
      item.op !== 'delete' &&
      new TextEncoder().encode(JSON.stringify(item.data)).length >
        MINI_APP_LIMITS.storageValueMaxBytes
    )
      throw new MiniAppError('QuotaExceeded', 'Record exceeds 1 MiB.');
    if (item.op === 'insert') {
      const id = createOrderedUuid();
      await db.insert(rows).values({ appId, collection, id, data: item.data });
      ids.push(id);
    } else {
      const target = and(
        eq(rows.appId, appId),
        eq(rows.collection, collection),
        eq(rows.id, item.id),
      );
      const result =
        item.op === 'delete'
          ? await db.delete(rows).where(target).returning({ id: rows.id })
          : await db.update(rows).set({ data: item.data }).where(target).returning({ id: rows.id });
      if (!result.length) throw new MiniAppError('Unavailable', 'Record does not exist.');
      ids.push(item.id);
    }
  }
  const usage = await recordUsage(db, appId);
  if (
    usage.bytes > MINI_APP_LIMITS.recordBytesLimit ||
    usage.count > MINI_APP_LIMITS.recordCountLimit
  )
    throw new MiniAppError('QuotaExceeded', 'Database limit exceeded.');
  return batch ? { ids } : { id: ids[0]! };
}
