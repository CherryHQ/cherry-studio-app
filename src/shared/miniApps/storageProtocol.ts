import {
  MINI_APP_MAX_BRIDGE_MESSAGE_BYTES,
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
  type MiniAppTableQuery,
  type MiniAppTableRow,
  type MiniAppUndoInverse,
  type MiniAppUndoResult,
} from './types';
import {
  utf8ByteLength,
  validateJsonObject,
  validateJsonValue,
  validateKvKey,
  validateMiniAppId,
  validateMiniAppSummary,
  validateRowId,
  validateTableName,
} from './validation';

/** Per-appId transactional storage primitives implemented by filesystem storage (app) or memory (tests). */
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

function clampPositiveInt(value: unknown, fallback: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? Math.min(value, max)
    : fallback;
}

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
    case 'contains':
      return (
        typeof actual === 'string' &&
        typeof expected === 'string' &&
        actual.toLowerCase().includes(expected.toLowerCase())
      );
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
  if (typeof left === 'number' && typeof right === 'number') return left - right;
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
  return { rows: listPage(filtered, query), total: filtered.length };
}

// Leave room for the query/bridge envelope and stop before serializing a multi-MiB result.
function listPage<T>(items: readonly T[], options: { limit?: number; offset?: number }): T[] {
  const offset = clampPositiveInt(options.offset, 0, items.length);
  const limit = clampPositiveInt(options.limit, 50, 500);
  let remaining = MINI_APP_MAX_BRIDGE_MESSAGE_BYTES - 2048;
  const page: T[] = [];
  for (const item of items.slice(offset, offset + limit)) {
    remaining -= utf8ByteLength(JSON.stringify(item)) + 1;
    if (remaining < 0) {
      if (!page.length)
        throw new MiniAppProtocolError('quota_exceeded', 'Entry exceeds response limit.');
      break;
    }
    page.push(item);
  }
  return page;
}

/** Validates quotas/values and writes a full KV + table snapshot into an active write transaction. */
export async function writeMiniAppDataSnapshot(
  tx: MiniAppStorageTx,
  appId: string,
  snapshot: MiniAppDataSnapshot,
  now: number,
): Promise<void> {
  const kvEntries = Object.entries(snapshot.kv);
  if (kvEntries.length > MINI_APP_MAX_KV_KEYS) {
    throw new MiniAppProtocolError('quota_exceeded', 'Imported KV entries exceed quota.');
  }
  for (const [rawKey, rawValue] of kvEntries) {
    await tx.setKv(appId, {
      key: validateKvKey(rawKey),
      value: validateJsonValue(rawValue),
      updatedAt: now,
    });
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
        `Imported table "${table}" exceeds row quota.`,
      );
    }
    for (const row of rows) {
      await tx.upsertTableRow(appId, {
        table,
        id: validateRowId(row.id),
        data: validateJsonObject(row.data),
        createdAt: Number.isFinite(row.createdAt) ? row.createdAt : now,
        updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : now,
      });
    }
  }
}

type AppliedMutation = {
  inverse: MiniAppUndoInverse;
  affectedCount: number;
  row?: MiniAppTableRow;
  deleted?: boolean;
};

async function applyMutationOp(
  tx: MiniAppStorageTx,
  appId: string,
  op: MiniAppMutationOp,
  now: number,
  createId: () => string,
): Promise<AppliedMutation | null> {
  switch (op.kind) {
    case 'kv.set': {
      const key = validateKvKey(op.key);
      const value = validateJsonValue(op.value);
      const existing = await tx.getKv(appId, key);
      if (!existing && (await tx.countKv(appId)) >= MINI_APP_MAX_KV_KEYS) {
        throw new MiniAppProtocolError(
          'quota_exceeded',
          `KV store reached the ${MINI_APP_MAX_KV_KEYS}-key limit.`,
        );
      }
      await tx.setKv(appId, { key, value, updatedAt: now });
      return {
        inverse: existing
          ? { kind: 'kv.restore', key, value: existing.value, updatedAt: existing.updatedAt }
          : { kind: 'kv.delete', key },
        affectedCount: 1,
      };
    }
    case 'kv.delete': {
      const key = validateKvKey(op.key);
      const existing = await tx.getKv(appId, key);
      if (!existing) return null;
      await tx.deleteKv(appId, key);
      return {
        inverse: { kind: 'kv.restore', key, value: existing.value, updatedAt: existing.updatedAt },
        affectedCount: 1,
        deleted: true,
      };
    }
    case 'table.insert': {
      const table = validateTableName(op.table);
      const id = op.id !== undefined ? validateRowId(op.id) : createId();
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
      await tx.upsertTableRow(appId, row);
      return {
        inverse: previous
          ? { kind: 'table.restoreRows', table, rows: [previous] }
          : { kind: 'table.deleteRow', table, id },
        affectedCount: 1,
        row,
      };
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
      const row: MiniAppTableRow = {
        table,
        id,
        data: mergedData,
        createdAt: existing.createdAt,
        updatedAt: now,
      };
      await tx.upsertTableRow(appId, row);
      return {
        inverse: { kind: 'table.restoreRows', table, rows: [existing] },
        affectedCount: 1,
        row,
      };
    }
    case 'table.delete': {
      const table = validateTableName(op.table);
      const id = validateRowId(op.id);
      const existing = await tx.getTableRow(appId, table, id);
      if (!existing) return null;
      await tx.deleteTableRow(appId, table, id);
      return {
        inverse: { kind: 'table.restoreRows', table, rows: [existing] },
        affectedCount: 1,
        deleted: true,
      };
    }
    case 'table.clear': {
      const table = validateTableName(op.table);
      const removed = await tx.clearTable(appId, table);
      if (removed.length === 0) return null;
      return {
        inverse: { kind: 'table.restoreRows', table, rows: removed },
        affectedCount: removed.length,
      };
    }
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
            return { kind: 'kv.get', key, found: entry !== null, value: entry?.value ?? null };
          }
          case 'kv.list': {
            const prefix =
              typeof request.prefix === 'string' && request.prefix.length > 0
                ? request.prefix
                : undefined;
            const entries = await tx.listKv(appId, prefix);
            return { kind: 'kv.list', entries: listPage(entries, request), total: entries.length };
          }
          case 'tables.list':
            return { kind: 'tables.list', tables: await tx.listTables(appId) };
          case 'table.get': {
            const table = validateTableName(request.table);
            const id = validateRowId(request.id);
            return { kind: 'table.get', table, id, row: await tx.getTableRow(appId, table, id) };
          }
          case 'table.list': {
            const table = validateTableName(request.table);
            const result = applyTableQuery(await tx.listTableRows(appId, table), request.options);
            return { kind: 'table.list', table, rows: result.rows, total: result.total };
          }
          case 'table.query': {
            const table = validateTableName(request.table);
            const result = applyTableQuery(await tx.listTableRows(appId, table), request.query);
            return { kind: 'table.query', table, rows: result.rows, total: result.total };
          }
        }
      });
    },

    async mutate(rawAppId, op, meta) {
      const appId = validateMiniAppId(rawAppId);
      const summary = validateMiniAppSummary(meta.summary);
      return adapter.withWrite(async (tx) => {
        const now = getNow();
        const applied = await applyMutationOp(tx, appId, op, now, adapter.createId);
        if (!applied) {
          return {
            mutationId: null,
            summary,
            opKind: op.kind,
            affectedCount: 0,
            ...(op.kind === 'kv.delete' || op.kind === 'table.delete' ? { deleted: false } : {}),
          };
        }
        const mutationId = adapter.createId();
        await tx.appendMutationLog(
          {
            id: mutationId,
            appId,
            actor: meta.actor,
            summary,
            op:
              'key' in op
                ? { kind: op.kind, key: op.key.trim() }
                : { kind: op.kind, table: op.table },
            inverse: applied.inverse,
            undoneAt: null,
            createdAt: now,
          },
          MINI_APP_MAX_MUTATION_LOG,
        );
        return {
          mutationId,
          summary,
          opKind: op.kind,
          affectedCount: applied.affectedCount,
          ...(applied.row ? { row: applied.row } : {}),
          ...(applied.deleted !== undefined ? { deleted: applied.deleted } : {}),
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

        if (mutationId && (await tx.getLatestUndoableMutation(appId))?.id !== entry.id) {
          throw new MiniAppProtocolError(
            'not_latest',
            'Only the latest active mutation can be undone.',
          );
        }

        const { inverse } = entry;
        if (!inverse) {
          throw new MiniAppProtocolError(
            'corrupt_storage',
            'Missing undo data for active mutation.',
          );
        }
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
        const kv: Record<string, MiniAppJsonValue> = {};
        for (const entry of await tx.listKv(appId)) {
          kv[entry.key] = entry.value;
        }
        const tables: Record<string, Omit<MiniAppTableRow, 'table'>[]> = {};
        for (const table of await tx.listTables(appId)) {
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
      await adapter.withWrite((tx) => writeMiniAppDataSnapshot(tx, appId, snapshot, now));
    },
  };
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}

/** Deterministic in-memory storage adapter for unit tests and protocol verification. */
export function createInMemoryMiniAppStorageAdapter(options?: {
  now?: () => number;
}): MiniAppStorageAdapter {
  let sequence = 0;
  const kvByApp = new Map<string, Map<string, MiniAppKvEntry>>();
  const tablesByApp = new Map<string, Map<string, Map<string, MiniAppTableRow>>>();
  const logsByApp = new Map<string, MiniAppMutationLogEntry[]>();

  const appKv = (appId: string) => getOrCreate(kvByApp, appId, () => new Map());
  const appTables = (appId: string) => getOrCreate(tablesByApp, appId, () => new Map());
  const appLogs = (appId: string) => getOrCreate(logsByApp, appId, () => []);

  const tx: MiniAppStorageTx = {
    async getKv(appId, key) {
      const entry = appKv(appId).get(key);
      return entry ? cloneJson(entry) : null;
    },
    async listKv(appId, prefix) {
      return [...appKv(appId).values()]
        .filter((entry) => !prefix || entry.key.startsWith(prefix))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map(cloneJson);
    },
    async countKv(appId) {
      return appKv(appId).size;
    },
    async setKv(appId, entry) {
      appKv(appId).set(entry.key, cloneJson(entry));
    },
    async deleteKv(appId, key) {
      return appKv(appId).delete(key);
    },
    async listTables(appId) {
      return [...appTables(appId).entries()]
        .filter(([, rows]) => rows.size > 0)
        .map(([name]) => name)
        .sort();
    },
    async getTableRow(appId, table, id) {
      const row = appTables(appId).get(table)?.get(id);
      return row ? cloneJson(row) : null;
    },
    async listTableRows(appId, table) {
      const rows = appTables(appId).get(table);
      return rows ? [...rows.values()].map(cloneJson) : [];
    },
    async upsertTableRow(appId, row) {
      getOrCreate(appTables(appId), row.table, () => new Map()).set(row.id, cloneJson(row));
    },
    async deleteTableRow(appId, table, id) {
      return appTables(appId).get(table)?.delete(id) ?? false;
    },
    async clearTable(appId, table) {
      const tableMap = appTables(appId).get(table);
      if (!tableMap) return [];
      const removed = [...tableMap.values()].map(cloneJson);
      tableMap.clear();
      return removed;
    },
    async appendMutationLog(entry, maxEntries) {
      const logs = appLogs(entry.appId);
      logs.unshift(cloneJson(entry));
      if (logs.length > maxEntries) logs.length = maxEntries;
    },
    async getMutationLog(appId, mutationId) {
      const found = appLogs(appId).find((entry) => entry.id === mutationId);
      return found ? cloneJson(found) : null;
    },
    async getLatestUndoableMutation(appId) {
      const found = appLogs(appId).find((entry) => entry.undoneAt === null);
      return found ? cloneJson(found) : null;
    },
    async listMutationLogs(appId, limit) {
      return appLogs(appId).slice(0, limit).map(cloneJson);
    },
    async markMutationUndone(appId, mutationId, undoneAt) {
      const found = appLogs(appId).find((entry) => entry.id === mutationId);
      if (found) {
        found.undoneAt = undoneAt;
        found.inverse = null;
      }
    },
  };

  return {
    createId: () => `miniapp-id-${++sequence}`,
    now: options?.now,
    withRead: (fn) => fn(tx),
    withWrite: (fn) => fn(tx),
  };
}
