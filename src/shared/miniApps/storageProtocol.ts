import {
  MINI_APP_MAX_KV_KEYS,
  MINI_APP_MAX_MUTATION_LOG,
  MINI_APP_MAX_ROWS_PER_TABLE,
  MINI_APP_MAX_TABLES,
  MiniAppProtocolError,
  type MiniAppActor,
  type MiniAppDataSnapshot,
  type MiniAppJsonObject,
  type MiniAppJsonPrimitive,
  type MiniAppJsonValue,
  type MiniAppKvEntry,
  type MiniAppMutationExecutionResult,
  type MiniAppMutationLogEntry,
  type MiniAppMutationOp,
  type MiniAppQueryRequest,
  type MiniAppQueryResult,
  type MiniAppTableCondition,
  type MiniAppTableListOptions,
  type MiniAppTableQuery,
  type MiniAppTableRow,
  type MiniAppUndoInverse,
  type MiniAppUndoResult,
} from './types';
import {
  validateJsonObject,
  validateJsonValue,
  validateKvKey,
  validateMiniAppId,
  validateMiniAppSummary,
  validateRowId,
  validateTableName,
} from './validation';

/** Per-appId transactional storage primitives implemented by SQLite (app) or memory (tests). */
export interface MiniAppStorageTx {
  getKv(appId: string, key: string): Promise<MiniAppKvEntry | null>;
  listKv(appId: string, prefix?: string): Promise<MiniAppKvEntry[]>;
  countKv(appId: string): Promise<number>;
  setKv(appId: string, entry: MiniAppKvEntry): Promise<void>;
  deleteKv(appId: string, key: string): Promise<boolean>;

  listTables(appId: string): Promise<string[]>;
  getTableRow(appId: string, table: string, id: string): Promise<MiniAppTableRow | null>;
  listTableRows(appId: string, table: string): Promise<MiniAppTableRow[]>;
  upsertTableRow(appId: string, row: MiniAppTableRow): Promise<void>;
  deleteTableRow(appId: string, table: string, id: string): Promise<boolean>;
  clearTable(appId: string, table: string): Promise<MiniAppTableRow[]>;

  appendMutationLog(entry: MiniAppMutationLogEntry, maxEntries: number): Promise<void>;
  getMutationLog(appId: string, mutationId: string): Promise<MiniAppMutationLogEntry | null>;
  getLatestUndoableMutation(appId: string): Promise<MiniAppMutationLogEntry | null>;
  listMutationLogs(appId: string, limit: number): Promise<MiniAppMutationLogEntry[]>;
  markMutationUndone(appId: string, mutationId: string, undoneAt: number): Promise<void>;
}

export interface MiniAppStorageAdapter {
  withRead<T>(fn: (tx: MiniAppStorageTx) => Promise<T>): Promise<T>;
  withWrite<T>(fn: (tx: MiniAppStorageTx) => Promise<T>): Promise<T>;
  createId: () => string;
  now?: () => number;
}

export type MiniAppStorageController = {
  query(appId: string, request: MiniAppQueryRequest): Promise<MiniAppQueryResult>;
  mutate(
    appId: string,
    op: MiniAppMutationOp,
    meta: { actor: MiniAppActor; summary?: string },
  ): Promise<MiniAppMutationExecutionResult>;
  listMutations(appId: string, limit?: number): Promise<MiniAppMutationLogEntry[]>;
  undo(appId: string, mutationId?: string): Promise<MiniAppUndoResult>;
  exportData(appId: string): Promise<MiniAppDataSnapshot>;
  importData(appId: string, snapshot: MiniAppDataSnapshot): Promise<void>;
};

const VALID_CONDITION_OPS = new Set<MiniAppTableCondition['op']>([
  'eq',
  'neq',
  'contains',
  'gt',
  'gte',
  'lt',
  'lte',
]);

function readRowField(row: MiniAppTableRow, field: string): unknown {
  if (field === 'id') return row.id;
  if (field === 'createdAt') return row.createdAt;
  if (field === 'updatedAt') return row.updatedAt;
  return row.data[field];
}

function matchesCondition(row: MiniAppTableRow, condition: MiniAppTableCondition): boolean {
  const actual = readRowField(row, condition.field);
  const expected: MiniAppJsonPrimitive = condition.value;
  switch (condition.op) {
    case 'eq':
      return actual === expected;
    case 'neq':
      return actual !== expected;
    case 'contains': {
      if (typeof actual !== 'string' || typeof expected !== 'string') return false;
      return actual.toLowerCase().includes(expected.toLowerCase());
    }
    case 'gt':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'lt':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
  }
}

function compareFieldValues(left: unknown, right: unknown): number {
  if (left === right) return 0;
  if (left === undefined || left === null) return 1;
  if (right === undefined || right === null) return -1;
  if (typeof left === 'number' && typeof right === 'number') {
    return left - right;
  }
  const leftText = String(left);
  const rightText = String(right);
  return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
}

export function applyTableQuery(
  rows: readonly MiniAppTableRow[],
  query: MiniAppTableQuery = {},
): { rows: MiniAppTableRow[]; total: number } {
  const conditions = query.where ?? [];
  for (const condition of conditions) {
    if (
      typeof condition.field !== 'string' ||
      !condition.field.trim() ||
      !VALID_CONDITION_OPS.has(condition.op)
    ) {
      throw new MiniAppProtocolError('invalid_input', 'Invalid table query condition.');
    }
  }
  const filtered = conditions.length
    ? rows.filter((row) => conditions.every((condition) => matchesCondition(row, condition)))
    : [...rows];
  const orderBy = query.orderBy ?? 'updatedAt';
  const direction = query.orderDirection === 'asc' ? 1 : -1;
  filtered.sort((left, right) => {
    const cmp = compareFieldValues(readRowField(left, orderBy), readRowField(right, orderBy));
    if (cmp !== 0) return cmp * direction;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  const total = filtered.length;
  const offset =
    typeof query.offset === 'number' && Number.isInteger(query.offset) && query.offset > 0
      ? query.offset
      : 0;
  const limit =
    typeof query.limit === 'number' && Number.isInteger(query.limit) && query.limit > 0
      ? Math.min(query.limit, 500)
      : 100;
  return {
    rows: filtered.slice(offset, offset + limit),
    total,
  };
}

function defaultMutationSummary(op: MiniAppMutationOp): string {
  switch (op.kind) {
    case 'kv.set':
      return `Set "${op.key}"`;
    case 'kv.delete':
      return `Deleted "${op.key}"`;
    case 'table.insert':
      return `Added row to ${op.table}`;
    case 'table.update':
      return `Updated row in ${op.table}`;
    case 'table.delete':
      return `Deleted row from ${op.table}`;
    case 'table.clear':
      return `Cleared ${op.table}`;
  }
}

export function createMiniAppStorageController(
  adapter: MiniAppStorageAdapter,
): MiniAppStorageController {
  const getNow = () => (adapter.now ? adapter.now() : Date.now());

  return {
    async query(rawAppId, request) {
      const appId = validateMiniAppId(rawAppId);
      return adapter.withRead(async (tx) => {
        switch (request.kind) {
          case 'kv.get': {
            const key = validateKvKey(request.key);
            const entry = await tx.getKv(appId, key);
            return {
              kind: 'kv.get',
              key,
              found: entry !== null,
              value: entry ? entry.value : null,
            };
          }
          case 'kv.list': {
            const prefix =
              typeof request.prefix === 'string' && request.prefix.length > 0
                ? request.prefix
                : undefined;
            const limit =
              typeof request.limit === 'number' &&
              Number.isInteger(request.limit) &&
              request.limit > 0
                ? Math.min(request.limit, 500)
                : 200;
            const entries = await tx.listKv(appId, prefix);
            return { kind: 'kv.list', entries: entries.slice(0, limit) };
          }
          case 'tables.list': {
            const tables = await tx.listTables(appId);
            return { kind: 'tables.list', tables };
          }
          case 'table.get': {
            const table = validateTableName(request.table);
            const id = validateRowId(request.id);
            const row = await tx.getTableRow(appId, table, id);
            return { kind: 'table.get', table, id, row };
          }
          case 'table.list': {
            const table = validateTableName(request.table);
            const allRows = await tx.listTableRows(appId, table);
            const result = applyTableQuery(allRows, request.options);
            return { kind: 'table.list', table, rows: result.rows, total: result.total };
          }
          case 'table.query': {
            const table = validateTableName(request.table);
            const allRows = await tx.listTableRows(appId, table);
            const result = applyTableQuery(allRows, request.query);
            return { kind: 'table.query', table, rows: result.rows, total: result.total };
          }
        }
      });
    },

    async mutate(rawAppId, op, meta) {
      const appId = validateMiniAppId(rawAppId);
      const summary = validateMiniAppSummary(meta.summary, defaultMutationSummary(op));
      return adapter.withWrite(async (tx) => {
        const now = getNow();
        let inverse: MiniAppUndoInverse | null = null;
        let affectedCount = 0;
        let returnedRow: MiniAppTableRow | undefined;
        let deleted: boolean | undefined;

        switch (op.kind) {
          case 'kv.set': {
            const key = validateKvKey(op.key);
            const value = validateJsonValue(op.value);
            const existing = await tx.getKv(appId, key);
            if (!existing) {
              const count = await tx.countKv(appId);
              if (count >= MINI_APP_MAX_KV_KEYS) {
                throw new MiniAppProtocolError(
                  'quota_exceeded',
                  `KV store reached the ${MINI_APP_MAX_KV_KEYS}-key limit.`,
                );
              }
            }
            inverse = existing
              ? { kind: 'kv.restore', key, value: existing.value, updatedAt: existing.updatedAt }
              : { kind: 'kv.delete', key };
            await tx.setKv(appId, { key, value, updatedAt: now });
            affectedCount = 1;
            break;
          }
          case 'kv.delete': {
            const key = validateKvKey(op.key);
            const existing = await tx.getKv(appId, key);
            if (!existing) {
              return {
                mutationId: null,
                summary,
                opKind: op.kind,
                affectedCount: 0,
                deleted: false,
              };
            }
            inverse = {
              kind: 'kv.restore',
              key,
              value: existing.value,
              updatedAt: existing.updatedAt,
            };
            await tx.deleteKv(appId, key);
            affectedCount = 1;
            deleted = true;
            break;
          }
          case 'table.insert': {
            const table = validateTableName(op.table);
            const id = op.id !== undefined ? validateRowId(op.id) : adapter.createId();
            const data = validateJsonObject(op.data);
            const existingTables = await tx.listTables(appId);
            if (!existingTables.includes(table) && existingTables.length >= MINI_APP_MAX_TABLES) {
              throw new MiniAppProtocolError(
                'quota_exceeded',
                `Mini App reached the ${MINI_APP_MAX_TABLES}-table limit.`,
              );
            }
            const existingRows = await tx.listTableRows(appId, table);
            const previous = existingRows.find((row) => row.id === id) ?? null;
            if (!previous && existingRows.length >= MINI_APP_MAX_ROWS_PER_TABLE) {
              throw new MiniAppProtocolError(
                'quota_exceeded',
                `Table "${table}" reached the ${MINI_APP_MAX_ROWS_PER_TABLE}-row limit.`,
              );
            }
            const row: MiniAppTableRow = {
              table,
              id,
              data,
              createdAt: previous ? previous.createdAt : now,
              updatedAt: now,
            };
            inverse = previous
              ? { kind: 'table.restoreRows', table, rows: [previous] }
              : { kind: 'table.deleteRow', table, id };
            await tx.upsertTableRow(appId, row);
            affectedCount = 1;
            returnedRow = row;
            break;
          }
          case 'table.update': {
            const table = validateTableName(op.table);
            const id = validateRowId(op.id);
            const patch = validateJsonObject(op.patch);
            const existing = await tx.getTableRow(appId, table, id);
            if (!existing) {
              throw new MiniAppProtocolError(
                'not_found',
                `Row "${id}" was not found in table "${table}".`,
              );
            }
            const mergedData: MiniAppJsonObject =
              op.merge === false ? patch : validateJsonObject({ ...existing.data, ...patch });
            const nextRow: MiniAppTableRow = {
              table,
              id,
              data: mergedData,
              createdAt: existing.createdAt,
              updatedAt: now,
            };
            inverse = { kind: 'table.restoreRows', table, rows: [existing] };
            await tx.upsertTableRow(appId, nextRow);
            affectedCount = 1;
            returnedRow = nextRow;
            break;
          }
          case 'table.delete': {
            const table = validateTableName(op.table);
            const id = validateRowId(op.id);
            const existing = await tx.getTableRow(appId, table, id);
            if (!existing) {
              return {
                mutationId: null,
                summary,
                opKind: op.kind,
                affectedCount: 0,
                deleted: false,
              };
            }
            inverse = { kind: 'table.restoreRows', table, rows: [existing] };
            await tx.deleteTableRow(appId, table, id);
            affectedCount = 1;
            deleted = true;
            break;
          }
          case 'table.clear': {
            const table = validateTableName(op.table);
            const removed = await tx.clearTable(appId, table);
            if (removed.length === 0) {
              return {
                mutationId: null,
                summary,
                opKind: op.kind,
                affectedCount: 0,
              };
            }
            inverse = { kind: 'table.restoreRows', table, rows: removed };
            affectedCount = removed.length;
            break;
          }
        }

        const mutationId = adapter.createId();
        await tx.appendMutationLog(
          {
            id: mutationId,
            appId,
            actor: meta.actor,
            summary,
            op,
            inverse,
            undoneAt: null,
            createdAt: now,
          },
          MINI_APP_MAX_MUTATION_LOG,
        );

        return {
          mutationId,
          summary,
          opKind: op.kind,
          affectedCount,
          ...(returnedRow ? { row: returnedRow } : {}),
          ...(deleted !== undefined ? { deleted } : {}),
        };
      });
    },

    async listMutations(rawAppId, limit = 30) {
      const appId = validateMiniAppId(rawAppId);
      const bounded = Math.max(1, Math.min(MINI_APP_MAX_MUTATION_LOG, Math.floor(limit)));
      return adapter.withRead((tx) => tx.listMutationLogs(appId, bounded));
    },

    async undo(rawAppId, mutationId) {
      const appId = validateMiniAppId(rawAppId);
      return adapter.withWrite(async (tx) => {
        const entry = mutationId
          ? await tx.getMutationLog(appId, mutationId)
          : await tx.getLatestUndoableMutation(appId);
        if (!entry) {
          if (mutationId) {
            throw new MiniAppProtocolError(
              'not_found',
              `Mutation "${mutationId}" was not found for this Mini App.`,
            );
          }
          return { undone: false, mutationId: null, summary: null, opKind: null };
        }
        if (entry.appId !== appId) {
          throw new MiniAppProtocolError(
            'isolation_violation',
            'Mutation does not belong to the requested Mini App.',
          );
        }
        if (entry.undoneAt !== null) {
          throw new MiniAppProtocolError(
            'already_undone',
            'This mutation has already been undone.',
          );
        }

        const { inverse } = entry;
        switch (inverse.kind) {
          case 'kv.restore':
            await tx.setKv(appId, {
              key: inverse.key,
              value: inverse.value,
              updatedAt: inverse.updatedAt,
            });
            break;
          case 'kv.delete':
            await tx.deleteKv(appId, inverse.key);
            break;
          case 'table.deleteRow':
            await tx.deleteTableRow(appId, inverse.table, inverse.id);
            break;
          case 'table.restoreRows':
            for (const row of inverse.rows) {
              await tx.upsertTableRow(appId, row);
            }
            break;
        }

        await tx.markMutationUndone(appId, entry.id, getNow());
        return {
          undone: true,
          mutationId: entry.id,
          summary: entry.summary,
          opKind: entry.op.kind,
        };
      });
    },

    async exportData(rawAppId) {
      const appId = validateMiniAppId(rawAppId);
      return adapter.withRead(async (tx) => {
        const kvEntries = await tx.listKv(appId);
        const kv: Record<string, MiniAppJsonValue> = {};
        for (const entry of kvEntries) {
          kv[entry.key] = entry.value;
        }
        const tableNames = await tx.listTables(appId);
        const tables: Record<string, Omit<MiniAppTableRow, 'table'>[]> = {};
        for (const table of tableNames) {
          const rows = await tx.listTableRows(appId, table);
          tables[table] = rows.map(({ id, data, createdAt, updatedAt }) => ({
            id,
            data,
            createdAt,
            updatedAt,
          }));
        }
        return { kv, tables };
      });
    },

    async importData(rawAppId, snapshot) {
      const appId = validateMiniAppId(rawAppId);
      const now = getNow();
      await adapter.withWrite(async (tx) => {
        const kvEntries = Object.entries(snapshot.kv);
        if (kvEntries.length > MINI_APP_MAX_KV_KEYS) {
          throw new MiniAppProtocolError('quota_exceeded', 'Imported KV entries exceed quota.');
        }
        for (const [rawKey, rawValue] of kvEntries) {
          const key = validateKvKey(rawKey);
          const value = validateJsonValue(rawValue);
          await tx.setKv(appId, { key, value, updatedAt: now });
        }
        const tableEntries = Object.entries(snapshot.tables);
        if (tableEntries.length > MINI_APP_MAX_TABLES) {
          throw new MiniAppProtocolError('quota_exceeded', 'Imported tables exceed quota.');
        }
        for (const [rawTable, rows] of tableEntries) {
          const table = validateTableName(rawTable);
          if (rows.length > MINI_APP_MAX_ROWS_PER_TABLE) {
            throw new MiniAppProtocolError(
              'quota_exceeded',
              `Imported rows for table "${table}" exceed quota.`,
            );
          }
          for (const row of rows) {
            const id = validateRowId(row.id);
            const data = validateJsonObject(row.data);
            await tx.upsertTableRow(appId, {
              table,
              id,
              data,
              createdAt: Number.isFinite(row.createdAt) ? row.createdAt : now,
              updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : now,
            });
          }
        }
      });
    },
  };
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Deterministic in-memory storage adapter for unit tests and protocol verification. */
export function createInMemoryMiniAppStorageAdapter(options?: {
  now?: () => number;
}): MiniAppStorageAdapter {
  let sequence = 0;
  const kvByApp = new Map<string, Map<string, MiniAppKvEntry>>();
  const tablesByApp = new Map<string, Map<string, Map<string, MiniAppTableRow>>>();
  const logsByApp = new Map<string, MiniAppMutationLogEntry[]>();

  const getAppKv = (appId: string) => {
    let map = kvByApp.get(appId);
    if (!map) {
      map = new Map();
      kvByApp.set(appId, map);
    }
    return map;
  };

  const getAppTables = (appId: string) => {
    let map = tablesByApp.get(appId);
    if (!map) {
      map = new Map();
      tablesByApp.set(appId, map);
    }
    return map;
  };

  const getAppLogs = (appId: string) => {
    let list = logsByApp.get(appId);
    if (!list) {
      list = [];
      logsByApp.set(appId, list);
    }
    return list;
  };

  const tx: MiniAppStorageTx = {
    async getKv(appId, key) {
      const entry = getAppKv(appId).get(key);
      return entry ? cloneJson(entry) : null;
    },
    async listKv(appId, prefix) {
      const entries = [...getAppKv(appId).values()].filter(
        (entry) => !prefix || entry.key.startsWith(prefix),
      );
      entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      return entries.map(cloneJson);
    },
    async countKv(appId) {
      return getAppKv(appId).size;
    },
    async setKv(appId, entry) {
      getAppKv(appId).set(entry.key, cloneJson(entry));
    },
    async deleteKv(appId, key) {
      return getAppKv(appId).delete(key);
    },
    async listTables(appId) {
      return [...getAppTables(appId).entries()]
        .filter(([, rows]) => rows.size > 0)
        .map(([name]) => name)
        .sort();
    },
    async getTableRow(appId, table, id) {
      const row = getAppTables(appId).get(table)?.get(id);
      return row ? cloneJson(row) : null;
    },
    async listTableRows(appId, table) {
      const rows = getAppTables(appId).get(table);
      return rows ? [...rows.values()].map(cloneJson) : [];
    },
    async upsertTableRow(appId, row) {
      const tables = getAppTables(appId);
      let tableMap = tables.get(row.table);
      if (!tableMap) {
        tableMap = new Map();
        tables.set(row.table, tableMap);
      }
      tableMap.set(row.id, cloneJson(row));
    },
    async deleteTableRow(appId, table, id) {
      return getAppTables(appId).get(table)?.delete(id) ?? false;
    },
    async clearTable(appId, table) {
      const tableMap = getAppTables(appId).get(table);
      if (!tableMap) return [];
      const removed = [...tableMap.values()].map(cloneJson);
      tableMap.clear();
      return removed;
    },
    async appendMutationLog(entry, maxEntries) {
      const logs = getAppLogs(entry.appId);
      logs.unshift(cloneJson(entry));
      if (logs.length > maxEntries) {
        logs.length = maxEntries;
      }
    },
    async getMutationLog(appId, mutationId) {
      const found = getAppLogs(appId).find((entry) => entry.id === mutationId);
      return found ? cloneJson(found) : null;
    },
    async getLatestUndoableMutation(appId) {
      const found = getAppLogs(appId).find((entry) => entry.undoneAt === null);
      return found ? cloneJson(found) : null;
    },
    async listMutationLogs(appId, limit) {
      return getAppLogs(appId).slice(0, limit).map(cloneJson);
    },
    async markMutationUndone(appId, mutationId, undoneAt) {
      const found = getAppLogs(appId).find((entry) => entry.id === mutationId);
      if (found) found.undoneAt = undoneAt;
    },
  };

  return {
    createId: () => {
      sequence += 1;
      return `miniapp-id-${sequence}`;
    },
    now: options?.now,
    withRead: (fn) => fn(tx),
    withWrite: (fn) => fn(tx),
  };
}

export type { MiniAppTableListOptions };
