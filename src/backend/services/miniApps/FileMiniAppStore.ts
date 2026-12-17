import { Directory, File, Paths } from 'expo-file-system';
import { v4 as uuidv4 } from 'uuid';

import type { MiniAppDetail, UpdateMiniAppMetadataInput } from '@/shared/contracts/miniApps';
import {
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
  computeContentHash,
  normalizeMiniAppIcon,
  normalizeMiniAppTone,
  planVersionRollback,
  retainLatestVersions,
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
  rootPath?: () => readonly string[];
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

function defaultMiniAppsRoot(): readonly string[] {
  return [Paths.document.uri, 'mini-apps'];
}

/** Expo `Directory`/`File` implementation with unique-temp write-and-move atomic commits. */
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

function parseManifest(raw: string | null): StoredMiniAppManifest | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredMiniAppManifest> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.schemaVersion !== 1 ||
      !parsed.app ||
      !Array.isArray(parsed.versions)
    ) {
      return null;
    }
    const app: MiniAppRecord = {
      ...parsed.app,
      icon: normalizeMiniAppIcon(parsed.app.icon),
      tone: normalizeMiniAppTone(parsed.app.tone),
      pinnedToMore: Boolean(parsed.app.pinnedToMore),
      sourceFileEntryId: parsed.app.sourceFileEntryId ?? null,
      sourceFilename: parsed.app.sourceFilename ?? null,
    };
    const versions = parsed.versions
      .map((entry) => ({
        ...entry,
        sourceFileEntryId: entry.sourceFileEntryId ?? null,
        restoredFromVersion: entry.restoredFromVersion ?? null,
      }))
      .sort((left, right) => right.version - left.version);
    return { schemaVersion: 1, app, versions };
  } catch {
    return null;
  }
}

function parseStoredData(raw: string | null): StoredMiniAppData {
  if (!raw) return emptyStoredData();
  try {
    const parsed = JSON.parse(raw) as Partial<StoredMiniAppData> | null;
    if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) {
      return emptyStoredData();
    }
    return {
      schemaVersion: 1,
      kv: parsed.kv && typeof parsed.kv === 'object' ? parsed.kv : {},
      tables: parsed.tables && typeof parsed.tables === 'object' ? parsed.tables : {},
      mutations: Array.isArray(parsed.mutations) ? parsed.mutations : [],
    };
  } catch {
    return emptyStoredData();
  }
}

function applyMetadataPatch(
  existing: MiniAppRecord,
  patch: UpdateMiniAppMetadataInput & {
    sourceFileEntryId?: string | null;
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
      if (found) found.undoneAt = undoneAt;
    },
  };
}

/**
 * Durable, app-isolated filesystem store rooted under `<documents>/mini-apps/<appId>/`.
 *
 * Layout per app:
 * - `manifest.json`: metadata + bounded version summaries (newest-first, max 10)
 * - `versions/v<n>.html`: standalone HTML snapshots kept completely outside `cherry.db`
 * - `data.json`: isolated KV entries, lightweight tables, and mutation undo ledger
 *
 * All mutations per `appId` are serialized through an async mutex and committed via
 * atomic temp-file write-and-move so concurrent updates never race or corrupt state.
 */
export class FileMiniAppStore {
  private readonly fs: MiniAppFileSystem;
  private readonly rootPath: () => readonly string[];
  private readonly assertWritable: () => void;
  private readonly createId: () => string;
  private readonly now: () => number;
  private readonly appLocks = new Map<string, Promise<void>>();

  constructor(deps: FileMiniAppStoreDependencies = {}) {
    this.fs = deps.fs ?? expoMiniAppFileSystem;
    this.rootPath = deps.rootPath ?? defaultMiniAppsRoot;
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

  private manifestPath(appId: string): readonly string[] {
    return [...this.rootPath(), appId, 'manifest.json'];
  }

  private dataPath(appId: string): readonly string[] {
    return [...this.rootPath(), appId, 'data.json'];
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

  private async readManifest(appId: string): Promise<StoredMiniAppManifest | null> {
    return parseManifest(await this.fs.readText(this.manifestPath(appId)));
  }

  private async writeManifest(appId: string, manifest: StoredMiniAppManifest): Promise<void> {
    await this.fs.writeTextAtomic(this.manifestPath(appId), JSON.stringify(manifest));
  }

  private async readDataFile(appId: string): Promise<StoredMiniAppData> {
    return parseStoredData(await this.fs.readText(this.dataPath(appId)));
  }

  private async writeDataFile(appId: string, data: StoredMiniAppData): Promise<void> {
    await this.fs.writeTextAtomic(this.dataPath(appId), JSON.stringify(data));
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
            const loaded = await this.readDataFile(appId);
            cache.set(appId, loaded);
            return loaded;
          }),
        );
      },
      withWrite: async (fn) => {
        this.assertWritable();
        let lockedAppId: string | null = null;
        let releaseLock: (() => void) | null = null;
        let stagedData: StoredMiniAppData | null = null;
        let dirty = false;

        const loadStaged = async (
          rawAppId: string,
          mutating: boolean,
        ): Promise<StoredMiniAppData> => {
          const appId = validateMiniAppId(rawAppId);
          if (lockedAppId === null) {
            lockedAppId = appId;
            releaseLock = await this.acquireAppLock(appId);
            if (!this.fs.exists(this.manifestPath(appId))) {
              throw new MiniAppProtocolError('not_found', `Mini App "${appId}" was not found.`);
            }
            stagedData = await this.readDataFile(appId);
          } else if (lockedAppId !== appId) {
            throw new MiniAppProtocolError(
              'isolation_violation',
              'Mini App write transaction cannot span multiple apps.',
            );
          }
          if (mutating) dirty = true;
          return stagedData!;
        };

        try {
          const result = await fn(createDataStorageTx(loadStaged));
          if (dirty && lockedAppId && stagedData) {
            await this.writeDataFile(lockedAppId, stagedData);
          }
          return result;
        } finally {
          releaseLock?.();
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

  async findAppBySourceFile(fileEntryId: string): Promise<MiniAppRecord | null> {
    const manifests = await this.readAllManifests();
    const matches = manifests
      .map((entry) => entry.app)
      .filter((app) => app.sourceFileEntryId === fileEntryId)
      .sort((left, right) => right.updatedAt - left.updatedAt);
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
        const manifest = await this.readManifest(appId);
        if (!manifest) {
          throw new MiniAppProtocolError('not_found', `Mini App "${appId}" was not found.`);
        }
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
          summary: validateMiniAppSummary(input.summary, `Version v${nextVersion}`),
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
          await this.writeManifest(appId, { schemaVersion: 1, app: updatedApp, versions: kept });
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
      const app: MiniAppRecord = {
        id: appId,
        name: validateMiniAppName(input.name),
        description: validateMiniAppDescription(input.description),
        icon: normalizeMiniAppIcon(input.icon),
        tone: normalizeMiniAppTone(input.tone),
        pinnedToMore: Boolean(input.pinnedToMore),
        sourceFileEntryId: input.sourceFileEntryId ?? null,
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
        summary: validateMiniAppSummary(input.summary, 'Initial save'),
        sourceFileEntryId: input.sourceFileEntryId ?? null,
        restoredFromVersion: null,
        createdAt: now,
      };
      try {
        await this.fs.writeTextAtomic(this.versionPath(appId, 1), html);
        await this.writeManifest(appId, { schemaVersion: 1, app, versions: [firstVersion] });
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
      const manifest = await this.readManifest(validId);
      if (!manifest) {
        throw new MiniAppProtocolError('not_found', `Mini App "${validId}" was not found.`);
      }
      const updatedApp = applyMetadataPatch(manifest.app, patch, now);
      await this.writeManifest(validId, { ...manifest, app: updatedApp });
      return cloneJson(updatedApp);
    });
  }

  async restoreVersion(appId: string, targetVersion: number): Promise<MiniAppRecord> {
    this.assertWritable();
    const validId = validateMiniAppId(appId);
    const now = this.now();
    return this.withAppLock(validId, async () => {
      const manifest = await this.readManifest(validId);
      if (!manifest) {
        throw new MiniAppProtocolError('not_found', `Mini App "${validId}" was not found.`);
      }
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
        summary: plan.summary,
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
        await this.writeManifest(validId, { schemaVersion: 1, app: updatedApp, versions: kept });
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

  /** Atomically imports a decoded `.cherryapp` archive (metadata, versions, and optional data). */
  async importArchive(decoded: DecodedCherryAppArchive): Promise<MiniAppRecord> {
    this.assertWritable();
    const now = this.now();
    const appId = validateMiniAppId(this.createId());
    const archiveVersions =
      decoded.versions.length > 0
        ? decoded.versions
        : [{ version: 1, html: decoded.html, summary: 'Imported', createdAt: now }];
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
      const app: MiniAppRecord = {
        id: appId,
        name: decoded.manifest.name,
        description: decoded.manifest.description,
        icon: decoded.manifest.icon,
        tone: decoded.manifest.tone,
        pinnedToMore: decoded.manifest.pinnedToMore,
        sourceFileEntryId: null,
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
          await this.writeDataFile(appId, stagedData);
        }
        // Commit manifest last so listApps() never sees a partially imported directory.
        await this.writeManifest(appId, {
          schemaVersion: 1,
          app,
          versions: summaries.sort((left, right) => right.version - left.version),
        });
      } catch (error) {
        this.safeRemove(this.appDir(appId));
        throw error;
      }
      return cloneJson(app);
    });
  }
}
