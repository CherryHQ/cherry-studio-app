import { Directory, File } from 'expo-file-system';
import { v4 as uuidv4 } from 'uuid';
import * as z from 'zod';

import type { MiniAppDetail, UpdateMiniAppMetadataInput } from '@/shared/contracts/miniApps';
import {
  MINI_APP_BADGE_TONES,
  MINI_APP_ICON_IDS,
  MINI_APP_MAX_DATA_BYTES,
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
  computeContentHash,
  normalizeMiniAppIcon,
  normalizeMiniAppTone,
  planVersionRollback,
  retainLatestVersions,
  utf8ByteLength,
  validateMiniAppDescription,
  validateMiniAppHtml,
  validateMiniAppId,
  validateMiniAppName,
  validateMiniAppSummary,
  writeMiniAppDataSnapshot,
  type DecodedCherryAppArchive,
  type MiniAppBadgeTone,
  type MiniAppIconId,
  type MiniAppKvEntry,
  type MiniAppMutationLogEntry,
  type MiniAppRecord,
  type MiniAppStorageAdapter,
  type MiniAppStorageTx,
  type MiniAppTableRow,
  type MiniAppVersionSnapshot,
  type MiniAppVersionSummary,
} from '@/shared/miniApps';
import { safeParseJson } from '@/shared/utils/safeParseJson';

/** Minimal file-system port owned by `FileMiniAppStore`; tests swap in memory or temp-dir adapters. */
export interface MiniAppFileSystem {
  exists(path: readonly string[]): boolean;
  isDirectory(path: readonly string[]): boolean;
  listDirectories(path: readonly string[]): string[];
  readText(path: readonly string[]): Promise<string | null>;
  writeTextAtomic(path: readonly string[], content: string): Promise<void>;
  remove(path: readonly string[]): void;
}

export type FileMiniAppStoreDependencies = {
  fs?: MiniAppFileSystem;
  rootPath: () => readonly string[];
  assertWritable?: () => void;
  createId?: () => string;
  now?: () => number;
};

export type SaveMiniAppVersionRecordInput = {
  existingAppId?: string;
  html: string;
  name?: string;
  description?: string;
  icon?: MiniAppIconId;
  tone?: MiniAppBadgeTone;
  pinnedToMore?: boolean;
  sourceFileEntryId?: string | null;
  sourceLibraryFileId?: string | null;
  sourceFilename?: string | null;
  summary?: string;
};

type StoredMiniAppManifest = {
  schemaVersion: 1;
  app: MiniAppRecord;
  versions: MiniAppVersionSummary[];
};

type StoredMiniAppData = {
  schemaVersion: 1;
  kv: Record<string, MiniAppKvEntry>;
  tables: Record<string, Record<string, MiniAppTableRow>>;
  mutations: MiniAppMutationLogEntry[];
};

function emptyStoredData(): StoredMiniAppData {
  return { schemaVersion: 1, kv: {}, tables: {}, mutations: [] };
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function setOwnProperty<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Expo can remove the destination before moving the staged file. JSON recovery lives in the store. */
export const expoMiniAppFileSystem: MiniAppFileSystem = {
  exists: (path) => new File(...path).exists || new Directory(...path).exists,
  isDirectory: (path) => new Directory(...path).exists,
  listDirectories: (path) => {
    const dir = new Directory(...path);
    if (!dir.exists) return [];
    return dir
      .list()
      .filter((entry): entry is Directory => entry instanceof Directory)
      .map((entry) => entry.name);
  },
  readText: async (path) => {
    const file = new File(...path);
    return file.exists ? file.text() : null;
  },
  writeTextAtomic: async (path, content) => {
    const destination = new File(...path);
    destination.parentDirectory.create({ intermediates: true, idempotent: true });
    const tempName = `.${destination.name}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    const temporary = new File(destination.parentDirectory, tempName);
    try {
      temporary.create({ overwrite: true });
      await temporary.write(content);
      await temporary.move(destination, { overwrite: true });
    } catch (error) {
      if (temporary.exists) {
        try {
          temporary.delete();
        } catch {
          // Preserve the original write/move failure.
        }
      }
      throw error;
    }
  },
  remove: (path) => {
    const dir = new Directory(...path);
    if (dir.exists) {
      dir.delete();
      return;
    }
    const file = new File(...path);
    if (file.exists) file.delete();
  },
};

type MemNode = { kind: 'dir'; children: Map<string, MemNode> } | { kind: 'file'; content: string };

/** Deterministic in-memory `MiniAppFileSystem` with directory semantics for unit tests. */
export function createInMemoryMiniAppFileSystem(): MiniAppFileSystem {
  const root: MemNode = { kind: 'dir', children: new Map() };
  const splitSegments = (path: readonly string[]) =>
    path.flatMap((segment) => segment.replace(/^file:\/\//, '').split('/')).filter(Boolean);

  const find = (path: readonly string[]): MemNode | null => {
    let node: MemNode = root;
    for (const segment of splitSegments(path)) {
      if (node.kind !== 'dir') return null;
      const next = node.children.get(segment);
      if (!next) return null;
      node = next;
    }
    return node;
  };

  const ensureDir = (segments: readonly string[]): Extract<MemNode, { kind: 'dir' }> => {
    let node: Extract<MemNode, { kind: 'dir' }> = root;
    for (const segment of segments) {
      const existing = node.children.get(segment);
      if (existing?.kind === 'dir') {
        node = existing;
      } else {
        const created: Extract<MemNode, { kind: 'dir' }> = { kind: 'dir', children: new Map() };
        node.children.set(segment, created);
        node = created;
      }
    }
    return node;
  };

  return {
    exists: (path) => find(path) !== null,
    isDirectory: (path) => find(path)?.kind === 'dir',
    listDirectories: (path) => {
      const node = find(path);
      if (node?.kind !== 'dir') return [];
      return [...node.children.entries()]
        .filter(([, child]) => child.kind === 'dir')
        .map(([name]) => name);
    },
    readText: async (path) => {
      const node = find(path);
      return node?.kind === 'file' ? node.content : null;
    },
    writeTextAtomic: async (path, content) => {
      const segments = splitSegments(path);
      const name = segments.at(-1);
      if (!name) throw new Error('Cannot write to empty path.');
      const parent = ensureDir(segments.slice(0, -1));
      parent.children.set(name, { kind: 'file', content });
    },
    remove: (path) => {
      const segments = splitSegments(path);
      const name = segments.at(-1);
      if (!name) return;
      const parent = find(segments.slice(0, -1));
      if (parent?.kind === 'dir') parent.children.delete(name);
    },
  };
}

const VersionSchema = z.object({
  id: z.string().min(1),
  appId: z.string(),
  version: z.int().positive(),
  htmlHash: z.string(),
  summary: z.string(),
  sourceFileEntryId: z.string().nullable(),
  restoredFromVersion: z.int().positive().nullable(),
  createdAt: z.number(),
});

const ManifestSchema = z.object({
  schemaVersion: z.literal(1),
  app: z.object({
    id: z.string(),
    name: z.string().min(1),
    description: z.string(),
    icon: z.enum(MINI_APP_ICON_IDS),
    tone: z.enum(MINI_APP_BADGE_TONES),
    pinnedToMore: z.boolean(),
    sourceFileEntryId: z.string().nullable(),
    sourceLibraryFileId: z.string().nullable().default(null),
    sourceFilename: z.string().nullable(),
    currentVersion: z.int().positive(),
    latestHtmlHash: z.string(),
    createdAt: z.number(),
    updatedAt: z.number(),
  }),
  versions: z.array(VersionSchema).min(1).max(MINI_APP_MAX_VERSIONS),
});

const RowSchema = z.object({
  table: z.string(),
  id: z.string(),
  data: z.record(z.string(), z.json()),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const MutationSchema = z.object({
  id: z.string().min(1),
  appId: z.string(),
  actor: z.enum(['app', 'agent', 'user']),
  summary: z.string(),
  op: z.union([
    z.object({ kind: z.enum(['kv.set', 'kv.delete']), key: z.string() }),
    z.object({
      kind: z.enum(['table.insert', 'table.update', 'table.delete', 'table.clear']),
      table: z.string(),
    }),
  ]),
  inverse: z
    .discriminatedUnion('kind', [
      z.object({
        kind: z.literal('kv.restore'),
        key: z.string(),
        value: z.json(),
        updatedAt: z.number(),
      }),
      z.object({ kind: z.literal('kv.delete'), key: z.string() }),
      z.object({
        kind: z.literal('table.restoreRows'),
        table: z.string(),
        rows: z.array(RowSchema),
      }),
      z.object({ kind: z.literal('table.deleteRow'), table: z.string(), id: z.string() }),
    ])
    .nullable(),
  undoneAt: z.number().nullable(),
  createdAt: z.number(),
});

const DataSchema = z.object({
  schemaVersion: z.literal(1),
  kv: z.record(z.string(), z.object({ key: z.string(), value: z.json(), updatedAt: z.number() })),
  tables: z.record(z.string(), z.record(z.string(), RowSchema)),
  mutations: z.array(MutationSchema),
});

function corruptStorage(file: string) {
  return new MiniAppProtocolError(
    'corrupt_storage',
    `Unreadable Mini App ${file}. Original file preserved.`,
  );
}

function applyMetadataPatch(
  existing: MiniAppRecord,
  patch: UpdateMiniAppMetadataInput & {
    sourceFileEntryId?: string | null;
    sourceLibraryFileId?: string | null;
    sourceFilename?: string | null;
  },
  now: number,
): MiniAppRecord {
  return {
    ...existing,
    ...(patch.name !== undefined ? { name: validateMiniAppName(patch.name) } : {}),
    ...(patch.description !== undefined
      ? { description: validateMiniAppDescription(patch.description) }
      : {}),
    ...(patch.icon !== undefined ? { icon: normalizeMiniAppIcon(patch.icon) } : {}),
    ...(patch.tone !== undefined ? { tone: normalizeMiniAppTone(patch.tone) } : {}),
    ...(patch.pinnedToMore !== undefined ? { pinnedToMore: patch.pinnedToMore } : {}),
    ...(patch.sourceFileEntryId !== undefined
      ? { sourceFileEntryId: patch.sourceFileEntryId }
      : {}),
    ...(patch.sourceLibraryFileId !== undefined
      ? { sourceLibraryFileId: patch.sourceLibraryFileId }
      : {}),
    ...(patch.sourceFilename !== undefined ? { sourceFilename: patch.sourceFilename } : {}),
    updatedAt: now,
  };
}

function createDataStorageTx(
  loadData: (appId: string, mutating: boolean) => Promise<StoredMiniAppData>,
): MiniAppStorageTx {
  return {
    async getKv(appId, key) {
      const data = await loadData(appId, false);
      const entry = Object.hasOwn(data.kv, key) ? data.kv[key] : undefined;
      return entry ? cloneJson(entry) : null;
    },

    async listKv(appId, prefix) {
      const data = await loadData(appId, false);
      return Object.values(data.kv)
        .filter((entry) => !prefix || entry.key.startsWith(prefix))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map(cloneJson);
    },

    async countKv(appId) {
      const data = await loadData(appId, false);
      return Object.keys(data.kv).length;
    },

    async setKv(appId, entry) {
      const data = await loadData(appId, true);
      setOwnProperty(data.kv, entry.key, cloneJson(entry));
    },

    async deleteKv(appId, key) {
      const data = await loadData(appId, true);
      if (!Object.hasOwn(data.kv, key)) return false;
      delete data.kv[key];
      return true;
    },

    async listTables(appId) {
      const data = await loadData(appId, false);
      return Object.entries(data.tables)
        .filter(([, rows]) => Object.keys(rows).length > 0)
        .map(([name]) => name)
        .sort();
    },

    async getTableRow(appId, table, id) {
      const data = await loadData(appId, false);
      const tableMap = Object.hasOwn(data.tables, table) ? data.tables[table] : undefined;
      const row = tableMap && Object.hasOwn(tableMap, id) ? tableMap[id] : undefined;
      return row ? cloneJson(row) : null;
    },

    async listTableRows(appId, table) {
      const data = await loadData(appId, false);
      const tableMap = Object.hasOwn(data.tables, table) ? data.tables[table] : undefined;
      return tableMap ? Object.values(tableMap).map(cloneJson) : [];
    },

    async upsertTableRow(appId, row) {
      const data = await loadData(appId, true);
      if (!Object.hasOwn(data.tables, row.table)) {
        setOwnProperty(data.tables, row.table, {});
      }
      setOwnProperty(data.tables[row.table]!, row.id, cloneJson(row));
    },

    async deleteTableRow(appId, table, id) {
      const data = await loadData(appId, true);
      const tableMap = Object.hasOwn(data.tables, table) ? data.tables[table] : undefined;
      if (!tableMap || !Object.hasOwn(tableMap, id)) return false;
      delete tableMap[id];
      if (Object.keys(tableMap).length === 0) delete data.tables[table];
      return true;
    },

    async clearTable(appId, table) {
      const data = await loadData(appId, true);
      const tableMap = Object.hasOwn(data.tables, table) ? data.tables[table] : undefined;
      if (!tableMap) return [];
      const removed = Object.values(tableMap).map(cloneJson);
      delete data.tables[table];
      return removed;
    },

    async appendMutationLog(entry, maxEntries) {
      const data = await loadData(entry.appId, true);
      data.mutations.unshift(cloneJson(entry));
      if (data.mutations.length > maxEntries) data.mutations.length = maxEntries;
    },

    async getMutationLog(appId, mutationId) {
      const data = await loadData(appId, false);
      const found = data.mutations.find((entry) => entry.id === mutationId);
      return found ? cloneJson(found) : null;
    },

    async getLatestUndoableMutation(appId) {
      const data = await loadData(appId, false);
      const found = data.mutations.find((entry) => entry.undoneAt === null);
      return found ? cloneJson(found) : null;
    },

    async listMutationLogs(appId, limit) {
      const data = await loadData(appId, false);
      return data.mutations.slice(0, limit).map(cloneJson);
    },

    async markMutationUndone(appId, mutationId, undoneAt) {
      const data = await loadData(appId, true);
      const found = data.mutations.find((entry) => entry.id === mutationId);
      if (found) {
        found.undoneAt = undoneAt;
        found.inverse = null;
      }
    },
  };
}

/**
 * Durable, app-isolated filesystem store rooted under `<profileRoot>/mini-apps/<appId>/`.
 *
 * Layout per app:
 * - `manifest.json`: metadata + bounded version summaries (newest-first, max 10)
 * - `versions/v<n>.html`: standalone HTML snapshots kept completely outside `cherry.db`
 * - `data.json`: isolated KV entries, lightweight tables, and mutation undo ledger
 *
 * All mutations per `appId` are serialized through an async mutex and backed by
 * the previous valid JSON snapshot while replacing a primary file.
 */
export class FileMiniAppStore {
  private readonly fs: MiniAppFileSystem;
  private readonly rootPath: () => readonly string[];
  private readonly assertWritable: () => void;
  private readonly createId: () => string;
  private readonly now: () => number;
  private readonly appLocks = new Map<string, Promise<void>>();

  constructor(deps: FileMiniAppStoreDependencies) {
    this.fs = deps.fs ?? expoMiniAppFileSystem;
    this.rootPath = deps.rootPath;
    this.assertWritable = deps.assertWritable ?? (() => {});
    this.createId = deps.createId ?? (() => uuidv4());
    this.now = deps.now ?? (() => Date.now());
  }

  private tryValidateAppId(appId: string): string | null {
    try {
      return validateMiniAppId(appId);
    } catch {
      return null;
    }
  }

  private appDir(appId: string): readonly string[] {
    return [...this.rootPath(), appId];
  }

  private versionPath(appId: string, version: number): readonly string[] {
    return [...this.rootPath(), appId, 'versions', `v${version}.html`];
  }

  private async acquireAppLock(appId: string): Promise<() => void> {
    const previous = this.appLocks.get(appId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.appLocks.set(appId, tail);
    await previous;
    return () => {
      release();
      if (this.appLocks.get(appId) === tail) {
        this.appLocks.delete(appId);
      }
    };
  }

  private async withAppLock<T>(appId: string, fn: () => Promise<T>): Promise<T> {
    const release = await this.acquireAppLock(appId);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  // Only the locked writer may rotate a verified primary into the backup. Loading a
  // backup never rewrites a damaged primary or races a writer doing its final move.
  private async readJson<T>(
    appId: string,
    file: 'manifest.json' | 'data.json',
    schema: z.ZodType<T>,
    forWrite: boolean,
  ) {
    const dir = this.appDir(appId);
    const primary = await this.fs.readText([...dir, file]);
    let parsed = primary === null ? null : safeParseJson(primary);
    const parsedPrimary = parsed?.ok;
    if (!parsed?.ok) {
      if (primary !== null && forWrite) throw corruptStorage(file);
      const backup = await this.fs.readText([...dir, file + '.bak']);
      if (backup === null && primary === null) return null;
      if (backup === null) throw corruptStorage(file);
      parsed = safeParseJson(backup);
    }
    if (!parsed.ok) throw corruptStorage(file);
    const value = parsed.value;
    if (
      value &&
      typeof value === 'object' &&
      'schemaVersion' in value &&
      value.schemaVersion !== 1
    ) {
      throw new MiniAppProtocolError(
        'unsupported_schema',
        `Unsupported Mini App ${file} schema version.`,
      );
    }
    const result = schema.safeParse(value);
    if (!result.success) throw corruptStorage(file);
    return { value: result.data, primary, recovered: !parsedPrimary };
  }

  private async loadManifest(appId: string, forWrite: boolean) {
    const snapshot = await this.readJson(appId, 'manifest.json', ManifestSchema, forWrite);
    if (!snapshot) return null;
    const { app, versions } = snapshot.value;
    if (
      app.id !== appId ||
      versions.some((v) => v.appId !== appId) ||
      versions[0]?.version !== app.currentVersion ||
      versions[0].htmlHash !== app.latestHtmlHash
    ) {
      throw corruptStorage('manifest.json');
    }
    if (snapshot.recovered) {
      // A successful newer commit may have evicted the oldest HTML in this backup.
      snapshot.value.versions = versions.filter((v) =>
        this.fs.exists(this.versionPath(appId, v.version)),
      );
      if (snapshot.value.versions[0]?.version !== app.currentVersion)
        throw corruptStorage('manifest.json');
    }
    return snapshot;
  }

  private async readManifest(appId: string): Promise<StoredMiniAppManifest | null> {
    return (await this.loadManifest(appId, false))?.value ?? null;
  }

  private async requireManifestForWrite(appId: string) {
    const snapshot = await this.loadManifest(appId, true);
    if (!snapshot)
      throw new MiniAppProtocolError('not_found', `Mini App "${appId}" was not found.`);
    return snapshot;
  }

  private async readDataFile(appId: string, forWrite: boolean) {
    const snapshot = await this.readJson(appId, 'data.json', DataSchema, forWrite);
    if (!snapshot) return { value: emptyStoredData(), primary: null };
    const { kv, tables, mutations } = snapshot.value;
    if (
      Object.entries(kv).some(([key, entry]) => entry.key !== key) ||
      Object.entries(tables).some(([table, rows]) =>
        Object.entries(rows).some(([id, row]) => row.table !== table || row.id !== id),
      ) ||
      mutations.some(
        (entry) => entry.appId !== appId || (entry.undoneAt === null && !entry.inverse),
      )
    ) {
      throw corruptStorage('data.json');
    }
    return snapshot;
  }

  private async writeJson(
    appId: string,
    file: 'manifest.json' | 'data.json',
    value: StoredMiniAppManifest | StoredMiniAppData,
    previous: string | null,
  ) {
    const raw = JSON.stringify(value);
    if (file === 'data.json' && utf8ByteLength(raw) > MINI_APP_MAX_DATA_BYTES) {
      throw new MiniAppProtocolError(
        'quota_exceeded',
        'Mini App data and undo history exceed the storage limit.',
      );
    }
    const dir = this.appDir(appId);
    if (previous !== null) await this.fs.writeTextAtomic([...dir, file + '.bak'], previous);
    await this.fs.writeTextAtomic([...dir, file], raw);
  }

  private safeRemove(path: readonly string[]): void {
    try {
      if (this.fs.exists(path)) this.fs.remove(path);
    } catch {
      // Best-effort cleanup of pruned snapshots or staged leftovers.
    }
  }

  private async readAllManifests(): Promise<StoredMiniAppManifest[]> {
    const dirs = this.fs.listDirectories(this.rootPath());
    const manifests: StoredMiniAppManifest[] = [];
    for (const dirName of dirs) {
      const appId = this.tryValidateAppId(dirName);
      if (!appId) continue;
      const manifest = await this.readManifest(appId);
      if (manifest && manifest.app.id === appId) manifests.push(manifest);
    }
    return manifests;
  }

  /** Storage adapter passed to `@/shared/miniApps`'s protocol controller. */
  createStorageAdapter(): MiniAppStorageAdapter {
    return {
      createId: this.createId,
      now: this.now,
      withRead: async (fn) => {
        const cache = new Map<string, StoredMiniAppData>();
        return fn(
          createDataStorageTx(async (rawAppId) => {
            const appId = validateMiniAppId(rawAppId);
            const cached = cache.get(appId);
            if (cached) return cached;
            const { value: loaded } = await this.readDataFile(appId, false);
            cache.set(appId, loaded);
            return loaded;
          }),
        );
      },
      withWrite: async (fn) => {
        this.assertWritable();
        const transaction: {
          appId?: string;
          release?: () => void;
          snapshot?: { value: StoredMiniAppData; primary: string | null };
        } = {};
        let dirty = false;

        const loadStaged = async (
          rawAppId: string,
          mutating: boolean,
        ): Promise<StoredMiniAppData> => {
          const appId = validateMiniAppId(rawAppId);
          if (!transaction.appId) {
            transaction.appId = appId;
            transaction.release = await this.acquireAppLock(appId);
            await this.requireManifestForWrite(appId);
            transaction.snapshot = await this.readDataFile(appId, true);
          } else if (transaction.appId !== appId) {
            throw new MiniAppProtocolError(
              'isolation_violation',
              'Mini App write transaction cannot span multiple apps.',
            );
          }
          if (mutating) dirty = true;
          return transaction.snapshot!.value;
        };

        try {
          const result = await fn(createDataStorageTx(loadStaged));
          const { appId, snapshot } = transaction;
          if (dirty && appId && snapshot) {
            await this.writeJson(appId, 'data.json', snapshot.value, snapshot.primary);
          }
          return result;
        } finally {
          transaction.release?.();
        }
      },
    };
  }

  async listApps(options?: { pinnedOnly?: boolean; search?: string }): Promise<MiniAppRecord[]> {
    const manifests = await this.readAllManifests();
    let records = manifests.map((entry) => cloneJson(entry.app));
    if (options?.pinnedOnly) {
      records = records.filter((app) => app.pinnedToMore);
      records.sort(
        (left, right) =>
          right.updatedAt - left.updatedAt ||
          (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
      );
    } else {
      records.sort(
        (left, right) =>
          Number(right.pinnedToMore) - Number(left.pinnedToMore) ||
          right.updatedAt - left.updatedAt ||
          (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
      );
    }
    const query = options?.search?.trim().toLowerCase();
    if (!query) return records;
    return records.filter(
      (app) =>
        app.name.toLowerCase().includes(query) ||
        app.description.toLowerCase().includes(query) ||
        (app.sourceFilename?.toLowerCase().includes(query) ?? false),
    );
  }

  async getAppById(appId: string): Promise<MiniAppRecord | null> {
    const validId = this.tryValidateAppId(appId);
    if (!validId) return null;
    const manifest = await this.readManifest(validId);
    return manifest ? cloneJson(manifest.app) : null;
  }

  async findAppBySourceFile(
    fileEntryId: string,
    libraryFileId: string | null,
  ): Promise<MiniAppRecord | null> {
    const manifests = await this.readAllManifests();
    const matches = manifests
      .map((entry) => entry.app)
      .filter(
        (app) =>
          app.sourceFileEntryId === fileEntryId ||
          (libraryFileId !== null && app.sourceLibraryFileId === libraryFileId),
      )
      .sort(
        (left, right) =>
          Number(right.sourceFileEntryId === fileEntryId) -
            Number(left.sourceFileEntryId === fileEntryId) || right.updatedAt - left.updatedAt,
      );
    return matches[0] ? cloneJson(matches[0]) : null;
  }

  async listVersions(appId: string): Promise<MiniAppVersionSummary[]> {
    const validId = this.tryValidateAppId(appId);
    if (!validId) return [];
    const manifest = await this.readManifest(validId);
    return manifest ? cloneJson(manifest.versions) : [];
  }

  async listVersionSnapshots(appId: string): Promise<MiniAppVersionSnapshot[]> {
    const validId = this.tryValidateAppId(appId);
    if (!validId) return [];
    const manifest = await this.readManifest(validId);
    if (!manifest) return [];
    const snapshots: MiniAppVersionSnapshot[] = [];
    for (const summary of manifest.versions) {
      const html = await this.fs.readText(this.versionPath(validId, summary.version));
      if (html !== null) snapshots.push({ ...cloneJson(summary), html });
    }
    return snapshots;
  }

  async getVersionHtml(appId: string, version: number): Promise<string | null> {
    const validId = this.tryValidateAppId(appId);
    if (!validId || !Number.isInteger(version) || version < 1) return null;
    const manifest = await this.readManifest(validId);
    if (!manifest?.versions.some((entry) => entry.version === version)) return null;
    return this.fs.readText(this.versionPath(validId, version));
  }

  async getAppDetail(appId: string): Promise<MiniAppDetail | null> {
    const validId = this.tryValidateAppId(appId);
    if (!validId) return null;
    const manifest = await this.readManifest(validId);
    if (!manifest) return null;
    const head =
      manifest.versions.find((entry) => entry.version === manifest.app.currentVersion) ??
      manifest.versions[0];
    if (!head) return null;
    const html = await this.fs.readText(this.versionPath(validId, head.version));
    if (html === null) return null;
    return {
      app: cloneJson(manifest.app),
      html,
      versions: cloneJson(manifest.versions),
    };
  }

  async saveAppVersion(input: SaveMiniAppVersionRecordInput): Promise<MiniAppRecord> {
    this.assertWritable();
    const html = validateMiniAppHtml(input.html);
    const htmlHash = computeContentHash(html);
    const now = this.now();

    if (input.existingAppId) {
      const appId = validateMiniAppId(input.existingAppId);
      return this.withAppLock(appId, async () => {
        const { value: manifest, primary } = await this.requireManifestForWrite(appId);
        const nextVersion =
          manifest.versions.reduce(
            (max, entry) => Math.max(max, entry.version),
            manifest.app.currentVersion,
          ) + 1;
        const nextSummary: MiniAppVersionSummary = {
          id: this.createId(),
          appId,
          version: nextVersion,
          htmlHash,
          summary: validateMiniAppSummary(input.summary),
          sourceFileEntryId:
            input.sourceFileEntryId !== undefined
              ? input.sourceFileEntryId
              : manifest.app.sourceFileEntryId,
          restoredFromVersion: null,
          createdAt: now,
        };
        const allVersions = [...manifest.versions, nextSummary];
        const { kept, prunedIds } = retainLatestVersions(allVersions, MINI_APP_MAX_VERSIONS);
        const prunedIdSet = new Set(prunedIds);
        const updatedApp: MiniAppRecord = {
          ...applyMetadataPatch(manifest.app, input, now),
          currentVersion: nextVersion,
          latestHtmlHash: htmlHash,
        };

        // Write HTML snapshot before committing manifest so manifest never points at a missing blob.
        const versionFile = this.versionPath(appId, nextVersion);
        await this.fs.writeTextAtomic(versionFile, html);
        try {
          await this.writeJson(
            appId,
            'manifest.json',
            { schemaVersion: 1, app: updatedApp, versions: kept },
            primary,
          );
        } catch (error) {
          this.safeRemove(versionFile);
          throw error;
        }

        for (const entry of manifest.versions) {
          if (prunedIdSet.has(entry.id)) {
            this.safeRemove(this.versionPath(appId, entry.version));
          }
        }
        return cloneJson(updatedApp);
      });
    }

    const appId = validateMiniAppId(this.createId());
    return this.withAppLock(appId, async () => {
      if (this.fs.exists(this.appDir(appId))) {
        throw new MiniAppProtocolError('invalid_input', 'Mini App directory already exists.');
      }
      const app: MiniAppRecord = {
        id: appId,
        name: validateMiniAppName(input.name),
        description: validateMiniAppDescription(input.description),
        icon: normalizeMiniAppIcon(input.icon),
        tone: normalizeMiniAppTone(input.tone),
        pinnedToMore: Boolean(input.pinnedToMore),
        sourceFileEntryId: input.sourceFileEntryId ?? null,
        sourceLibraryFileId: input.sourceLibraryFileId ?? null,
        sourceFilename: input.sourceFilename ?? null,
        currentVersion: 1,
        latestHtmlHash: htmlHash,
        createdAt: now,
        updatedAt: now,
      };
      const firstVersion: MiniAppVersionSummary = {
        id: this.createId(),
        appId,
        version: 1,
        htmlHash,
        summary: validateMiniAppSummary(input.summary),
        sourceFileEntryId: input.sourceFileEntryId ?? null,
        restoredFromVersion: null,
        createdAt: now,
      };
      try {
        await this.fs.writeTextAtomic(this.versionPath(appId, 1), html);
        await this.writeJson(
          appId,
          'manifest.json',
          { schemaVersion: 1, app, versions: [firstVersion] },
          null,
        );
      } catch (error) {
        this.safeRemove(this.appDir(appId));
        throw error;
      }
      return cloneJson(app);
    });
  }

  async updateMetadata(appId: string, patch: UpdateMiniAppMetadataInput): Promise<MiniAppRecord> {
    this.assertWritable();
    const validId = validateMiniAppId(appId);
    const now = this.now();
    return this.withAppLock(validId, async () => {
      const { value: manifest, primary } = await this.requireManifestForWrite(validId);
      const updatedApp = applyMetadataPatch(manifest.app, patch, now);
      await this.writeJson(validId, 'manifest.json', { ...manifest, app: updatedApp }, primary);
      return cloneJson(updatedApp);
    });
  }

  async restoreVersion(appId: string, targetVersion: number): Promise<MiniAppRecord> {
    this.assertWritable();
    const validId = validateMiniAppId(appId);
    const now = this.now();
    return this.withAppLock(validId, async () => {
      const { value: manifest, primary } = await this.requireManifestForWrite(validId);
      const snapshots: MiniAppVersionSnapshot[] = [];
      for (const entry of manifest.versions) {
        const html = await this.fs.readText(this.versionPath(validId, entry.version));
        if (html !== null) snapshots.push({ ...entry, html });
      }
      const plan = planVersionRollback(snapshots, targetVersion, manifest.app.currentVersion);
      const nextSummary: MiniAppVersionSummary = {
        id: this.createId(),
        appId: validId,
        version: plan.nextVersion,
        htmlHash: plan.htmlHash,
        summary: '',
        sourceFileEntryId: plan.sourceFileEntryId,
        restoredFromVersion: plan.restoredFromVersion,
        createdAt: now,
      };
      const { kept, prunedIds } = retainLatestVersions(
        [...manifest.versions, nextSummary],
        MINI_APP_MAX_VERSIONS,
      );
      const prunedIdSet = new Set(prunedIds);
      const updatedApp: MiniAppRecord = {
        ...manifest.app,
        currentVersion: plan.nextVersion,
        latestHtmlHash: plan.htmlHash,
        updatedAt: now,
      };

      // `data.json` is never touched during rollback so all user KV/table data and undo history survive.
      const versionFile = this.versionPath(validId, plan.nextVersion);
      await this.fs.writeTextAtomic(versionFile, plan.html);
      try {
        await this.writeJson(
          validId,
          'manifest.json',
          { schemaVersion: 1, app: updatedApp, versions: kept },
          primary,
        );
      } catch (error) {
        this.safeRemove(versionFile);
        throw error;
      }

      for (const entry of manifest.versions) {
        if (prunedIdSet.has(entry.id)) {
          this.safeRemove(this.versionPath(validId, entry.version));
        }
      }
      return cloneJson(updatedApp);
    });
  }

  async deleteApp(appId: string): Promise<boolean> {
    this.assertWritable();
    const validId = this.tryValidateAppId(appId);
    if (!validId) return false;
    return this.withAppLock(validId, async () => {
      const dir = this.appDir(validId);
      if (!this.fs.exists(dir)) return false;
      this.fs.remove(dir);
      return true;
    });
  }

  /** Publishes the manifest last when importing a decoded `.cherryapp` archive (metadata, versions, and optional data). */
  async importArchive(decoded: DecodedCherryAppArchive): Promise<MiniAppRecord> {
    this.assertWritable();
    const now = this.now();
    const appId = validateMiniAppId(this.createId());
    const archiveVersions =
      decoded.versions.length > 0
        ? decoded.versions
        : [{ version: 1, html: decoded.html, summary: '', createdAt: now }];
    const sortedVersions = [...archiveVersions]
      .sort((left, right) => left.version - right.version)
      .slice(-MINI_APP_MAX_VERSIONS);
    const head = sortedVersions[sortedVersions.length - 1]!;
    const headHash = computeContentHash(decoded.html);

    // Validate and stage KV/table snapshot in memory before writing any files.
    const stagedData = emptyStoredData();
    await writeMiniAppDataSnapshot(
      createDataStorageTx(async () => stagedData),
      appId,
      decoded.data,
      now,
    );

    return this.withAppLock(appId, async () => {
      if (this.fs.exists(this.appDir(appId))) {
        throw new MiniAppProtocolError('invalid_input', 'Mini App directory already exists.');
      }
      const app: MiniAppRecord = {
        id: appId,
        name: decoded.manifest.name,
        description: decoded.manifest.description,
        icon: decoded.manifest.icon,
        tone: decoded.manifest.tone,
        pinnedToMore: decoded.manifest.pinnedToMore,
        sourceFileEntryId: null,
        sourceLibraryFileId: null,
        sourceFilename: decoded.manifest.sourceFilename,
        currentVersion: head.version,
        latestHtmlHash: headHash,
        createdAt: now,
        updatedAt: now,
      };
      const summaries: MiniAppVersionSummary[] = [];
      try {
        for (const entry of sortedVersions) {
          const entryHtml = entry.version === head.version ? decoded.html : entry.html;
          await this.fs.writeTextAtomic(this.versionPath(appId, entry.version), entryHtml);
          summaries.push({
            id: this.createId(),
            appId,
            version: entry.version,
            htmlHash: computeContentHash(entryHtml),
            summary: entry.summary,
            sourceFileEntryId: null,
            restoredFromVersion: null,
            createdAt: entry.createdAt,
          });
        }
        const hasData =
          Object.keys(stagedData.kv).length > 0 || Object.keys(stagedData.tables).length > 0;
        if (hasData) {
          await this.writeJson(appId, 'data.json', stagedData, null);
        }
        // Commit manifest last so listApps() never sees a partially imported directory.
        await this.writeJson(
          appId,
          'manifest.json',
          {
            schemaVersion: 1,
            app,
            versions: summaries.sort((left, right) => right.version - left.version),
          },
          null,
        );
      } catch (error) {
        this.safeRemove(this.appDir(appId));
        throw error;
      }
      return cloneJson(app);
    });
  }
}
