import * as z from 'zod';

import {
  MiniAppMutationToolResultSchema,
  MiniAppUndoToolResultSchema,
  type MiniAppsModule,
} from '@/shared/contracts/miniApps';
import {
  isMiniAppProtocolError,
  type MiniAppJsonObject,
  type MiniAppJsonValue,
  type MiniAppMutationOp,
  type MiniAppQueryRequest,
  type MiniAppTableCondition,
} from '@/shared/miniApps';

import type { RuntimeTool, RuntimeToolResult } from '../runtime';
import { toolValidationError, toRuntimeInputSchema } from './runtimeToolSchema';

export type MiniAppToolsAccess = Pick<
  MiniAppsModule,
  'get' | 'list' | 'mutateData' | 'queryData' | 'undoMutation'
>;

const listSchema = z.strictObject({
  limit: z.number().int().min(1).max(100).optional().describe('Page size, defaults to 50.'),
  offset: z.number().int().min(0).optional().describe('Skip this many matching apps.'),
  search: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Optional filter matched against saved Mini App names and descriptions.'),
  pinned_only: z
    .boolean()
    .optional()
    .describe('When true, returns only Mini Apps pinned to the More Hub.'),
});

const querySchema = z.strictObject({
  app_id: z.string().trim().min(1).max(128).describe('Target Mini App id from miniapp_list.'),
  operation: z
    .enum(['kv_get', 'kv_list', 'tables_list', 'table_get', 'table_list', 'table_query'])
    .describe('Read operation to run against the Mini App isolated local store.'),
  key: z.string().trim().min(1).max(128).optional().describe('Required for kv_get.'),
  prefix: z.string().max(128).optional().describe('Optional key prefix filter for kv_list.'),
  table: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Required for table_get, table_list, and table_query.'),
  row_id: z.string().trim().min(1).max(128).optional().describe('Required for table_get.'),
  where_json: z
    .string()
    .max(32_000)
    .optional()
    .describe(
      'Optional JSON array of conditions for table_query, e.g. [{"field":"done","op":"eq","value":false}] with op in eq|neq|contains|gt|gte|lt|lte.',
    ),
  order_by: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional sort field for table_list/table_query (defaults to updatedAt).'),
  order_direction: z
    .enum(['asc', 'desc'])
    .optional()
    .describe('Optional sort direction for table_list/table_query (defaults to desc).'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe('Maximum number of rows or KV entries to return.'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(5_000)
    .optional()
    .describe(
      'Pagination offset for kv_list, table_list or table_query. Advance by the number returned until total is reached.',
    ),
});

const mutateSchema = z.strictObject({
  app_id: z.string().trim().min(1).max(128).describe('Target Mini App id from miniapp_list.'),
  operation: z
    .enum(['kv_set', 'kv_delete', 'table_insert', 'table_update', 'table_delete', 'table_clear'])
    .describe(
      'Mutation to apply to the Mini App isolated local store. Every write is logged for one-tap undo.',
    ),
  key: z.string().trim().min(1).max(128).optional().describe('Required for kv_set and kv_delete.'),
  table: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Required for table_insert, table_update, table_delete, and table_clear.'),
  row_id: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('Optional explicit id for table_insert; required for table_update and table_delete.'),
  value_json: z
    .string()
    .max(256_000)
    .optional()
    .describe(
      'JSON-encoded value required for kv_set (e.g. "42", "true", "\\"dark\\"", or "{\\"goal\\":8}").',
    ),
  data_json: z
    .string()
    .max(256_000)
    .optional()
    .describe(
      'JSON-encoded object required for table_insert (full row) or table_update (patch object).',
    ),
  merge: z
    .boolean()
    .optional()
    .describe(
      'For table_update: true (default) merges patch into existing data; false replaces data.',
    ),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe('Short user-facing description of the change displayed on the chat undo receipt.'),
});

const undoSchema = z.strictObject({
  app_id: z.string().trim().min(1).max(128).describe('Target Mini App id from miniapp_list.'),
  mutation_id: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('Optional guard. If provided it must identify the latest active mutation.'),
});

function ok(value: RuntimeToolResult['value']): RuntimeToolResult {
  return { value, artifacts: [] };
}

function failure(code: string, message: string): RuntimeToolResult {
  return { value: { status: 'error', code, message }, artifacts: [] };
}

function parseJsonValueParam(raw: string | undefined, fieldName: string): MiniAppJsonValue {
  if (raw === undefined) {
    throw new Error(`${fieldName} is required for this operation.`);
  }
  try {
    return JSON.parse(raw) as MiniAppJsonValue;
  } catch {
    throw new Error(`${fieldName} must be valid JSON.`);
  }
}

function parseJsonObjectParam(raw: string | undefined, fieldName: string): MiniAppJsonObject {
  const parsed = parseJsonValueParam(raw, fieldName);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`);
  }
  return parsed as MiniAppJsonObject;
}

function parseWhereConditions(raw: string | undefined): MiniAppTableCondition[] | undefined {
  if (!raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('where_json must be a valid JSON array.');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('where_json must be a JSON array of condition objects.');
  }
  return parsed as MiniAppTableCondition[];
}

function buildQueryRequest(input: z.infer<typeof querySchema>): MiniAppQueryRequest {
  switch (input.operation) {
    case 'kv_get':
      if (!input.key) throw new Error('key is required for kv_get.');
      return { kind: 'kv.get', key: input.key };
    case 'kv_list':
      return { kind: 'kv.list', prefix: input.prefix, limit: input.limit, offset: input.offset };
    case 'tables_list':
      return { kind: 'tables.list' };
    case 'table_get':
      if (!input.table || !input.row_id) {
        throw new Error('table and row_id are required for table_get.');
      }
      return { kind: 'table.get', table: input.table, id: input.row_id };
    case 'table_list':
      if (!input.table) throw new Error('table is required for table_list.');
      return {
        kind: 'table.list',
        table: input.table,
        options: {
          orderBy: input.order_by,
          orderDirection: input.order_direction,
          limit: input.limit,
          offset: input.offset,
        },
      };
    case 'table_query':
      if (!input.table) throw new Error('table is required for table_query.');
      return {
        kind: 'table.query',
        table: input.table,
        query: {
          where: parseWhereConditions(input.where_json),
          orderBy: input.order_by,
          orderDirection: input.order_direction,
          limit: input.limit,
          offset: input.offset,
        },
      };
  }
}

function buildMutationOp(input: z.infer<typeof mutateSchema>): MiniAppMutationOp {
  switch (input.operation) {
    case 'kv_set':
      if (!input.key) throw new Error('key is required for kv_set.');
      return {
        kind: 'kv.set',
        key: input.key,
        value: parseJsonValueParam(input.value_json, 'value_json'),
      };
    case 'kv_delete':
      if (!input.key) throw new Error('key is required for kv_delete.');
      return { kind: 'kv.delete', key: input.key };
    case 'table_insert':
      if (!input.table) throw new Error('table is required for table_insert.');
      return {
        kind: 'table.insert',
        table: input.table,
        id: input.row_id,
        data: parseJsonObjectParam(input.data_json, 'data_json'),
      };
    case 'table_update':
      if (!input.table || !input.row_id) {
        throw new Error('table and row_id are required for table_update.');
      }
      return {
        kind: 'table.update',
        table: input.table,
        id: input.row_id,
        patch: parseJsonObjectParam(input.data_json, 'data_json'),
        merge: input.merge,
      };
    case 'table_delete':
      if (!input.table || !input.row_id) {
        throw new Error('table and row_id are required for table_delete.');
      }
      return { kind: 'table.delete', table: input.table, id: input.row_id };
    case 'table_clear':
      if (!input.table) throw new Error('table is required for table_clear.');
      return { kind: 'table.clear', table: input.table };
  }
}

export function createMiniAppTools(miniApps: MiniAppToolsAccess): RuntimeTool[] {
  function tool<T>(
    name: string,
    description: string,
    schema: z.ZodType<T>,
    approval: 'auto' | 'ask',
    execute: (input: T, signal: AbortSignal) => Promise<RuntimeToolResult>,
  ): RuntimeTool {
    return {
      ref: { source: 'builtin', capabilityId: name },
      providerName: name,
      displayName: name,
      description,
      inputSchema: toRuntimeInputSchema(schema),
      approval,
      deferred: true,
      async execute({ input, signal }) {
        const parsed = schema.safeParse(input);
        if (!parsed.success) {
          return failure('miniapp_invalid_input', toolValidationError(parsed.error));
        }
        signal.throwIfAborted();
        try {
          return await execute(parsed.data, signal);
        } catch (error) {
          signal.throwIfAborted();
          if (isMiniAppProtocolError(error)) {
            return failure(`miniapp_${error.code}`, error.message);
          }
          return failure(
            'miniapp_error',
            error instanceof Error ? error.message : 'Mini App tool operation failed.',
          );
        }
      },
    };
  }

  return [
    tool(
      'miniapp_list',
      'List saved offline Mini Apps (id, name, description, version, pin state). Call this first before querying or mutating a Mini App.',
      listSchema,
      'auto',
      async (input) => {
        const apps = await miniApps.list({
          pinnedOnly: input.pinned_only,
          search: input.search,
        });
        const offset = input.offset ?? 0;
        const page = apps.slice(offset, offset + (input.limit ?? 50));
        return ok({
          status: 'ok',
          count: page.length,
          total: apps.length,
          apps: page.map((app) => ({
            id: app.id,
            name: app.name,
            description: app.description,
            icon: app.icon,
            tone: app.tone,
            pinnedToMore: app.pinnedToMore,
            currentVersion: app.currentVersion,
            updatedAt: app.updatedAt,
          })),
        });
      },
    ),

    tool(
      'miniapp_query',
      'Read isolated KV keys or structured table rows from a saved Mini App without modifying data.',
      querySchema,
      'auto',
      async (input) => {
        const detail = await miniApps.get(input.app_id);
        if (!detail) {
          return failure('miniapp_not_found', `Mini App "${input.app_id}" was not found.`);
        }
        const request = buildQueryRequest(input);
        const result = await miniApps.queryData(input.app_id, request);
        return ok({
          status: 'ok',
          appId: detail.app.id,
          appName: detail.app.name,
          result,
        });
      },
    ),

    tool(
      'miniapp_mutate',
      'Write, update, or delete KV or table data in a saved Mini App. Every mutation records a reversible undo entry shown as a one-tap undo receipt in chat.',
      mutateSchema,
      'ask',
      async (input) => {
        const detail = await miniApps.get(input.app_id);
        if (!detail) {
          return failure('miniapp_not_found', `Mini App "${input.app_id}" was not found.`);
        }
        const op = buildMutationOp(input);
        const result = await miniApps.mutateData(input.app_id, op, {
          actor: 'agent',
          summary: input.summary,
        });
        const receipt = MiniAppMutationToolResultSchema.parse({
          status: 'ok',
          appId: detail.app.id,
          appName: detail.app.name,
          appIcon: detail.app.icon,
          appTone: detail.app.tone,
          mutationId: result.mutationId,
          opKind: result.opKind,
          summary: result.summary,
          affectedCount: result.affectedCount,
          undoable: result.mutationId !== null,
          ...(input.table ? { table: input.table } : {}),
          ...(result.row?.id
            ? { rowId: result.row.id }
            : input.row_id
              ? { rowId: input.row_id }
              : {}),
          ...(input.key ? { key: input.key } : {}),
        });
        return ok(receipt);
      },
    ),

    tool(
      'miniapp_undo',
      'Undo only the latest active data mutation on a saved Mini App, restoring previous KV or table state.',
      undoSchema,
      'ask',
      async (input) => {
        const detail = await miniApps.get(input.app_id);
        if (!detail) {
          return failure('miniapp_not_found', `Mini App "${input.app_id}" was not found.`);
        }
        const result = await miniApps.undoMutation(input.app_id, input.mutation_id, 'agent');
        const receipt = MiniAppUndoToolResultSchema.parse({
          status: 'ok',
          appId: detail.app.id,
          appName: detail.app.name,
          undone: result.undone,
          mutationId: result.mutationId,
          summary: result.summary,
          opKind: result.opKind,
        });
        return ok(receipt);
      },
    ),
  ];
}
