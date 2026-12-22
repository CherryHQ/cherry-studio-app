/**
 * File-backed MiniApp store scoped under `storageDirectory()/Data/MiniApps/`.
 *
 * Layout:
 *   Data/MiniApps/
 *     registry.json (+ registry.json.bak)
 *     apps/<appDir>/<package files>
 *     data/<appDir>/storage.json (+ storage.json.bak)
 *     data/<appDir>/files/<filename>
 *
 * Writes preserve a `.bak` copy before replacing the target file, and reads distinguish
 * missing files from corrupt JSON (refusing to silently overwrite corrupt data).
 */

import { Directory, File, Paths } from 'expo-file-system';

import { storageDirectory } from '@/backend/data/storage/storagePaths';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  MINI_APP_LIMITS,
  MiniAppError,
  normalizePackagePath,
  type MiniAppRecord,
  type MiniAppUsageSnapshot,
} from '@/shared/miniApp';
import { safeParseJson } from '@/shared/utils/safeParseJson';

const logger = loggerService.withContext('FileMiniAppStore');
const MINI_APPS_DIRECTORY = ['Data', 'MiniApps'] as const;
const REGISTRY_FILE = 'registry.json';
const STORAGE_FILE = 'storage.json';
const BACKUP_SUFFIX = '.bak';
const SAFE_DATA_FILENAME = /^[A-Za-z0-9._ -]{1,255}$/;

export interface MiniAppFileSystem {
  exists(path: readonly string[]): boolean;
  isDirectory(path: readonly string[]): boolean;
  list(path: readonly string[]): string[];
  readBytes(path: readonly string[]): Promise<Uint8Array>;
  writeBytes(path: readonly string[], bytes: Uint8Array): Promise<void>;
  createDirectory(path: readonly string[]): void;
  move(from: readonly string[], to: readonly string[]): Promise<void> | void;
  remove(path: readonly string[]): void;
  toUri(path: readonly string[]): string;
}

export type MiniAppStorageRoots = {
  persistent: () => readonly string[];
  cache: () => readonly string[];
};

type RegistryDocument = {
  version: 1;
  apps: Record<string, MiniAppRecord>;
};

type StorageDocument = {
  version: 1;
  values: Record<string, string>;
};

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function safeAppDirectoryName(appId: string): string {
  // Reverse-DNS IDs only contain [a-z0-9.-], which is safe across iOS and Android filesystems.
  if (!/^[a-z0-9.-]+$/.test(appId) || appId.includes('..')) {
    throw new MiniAppError('InvalidArgument', `Invalid MiniApp ID: ${appId}`);
  }
  return appId;
}

export function assertSafeAppDataFilename(name: string): string {
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    !SAFE_DATA_FILENAME.test(trimmed)
  ) {
    throw new MiniAppError('InvalidArgument', `Invalid file name: ${name}`);
  }
  return trimmed;
}

function byteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

function isRegistryDocument(value: unknown): value is RegistryDocument {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    value.version === 1 &&
    'apps' in value &&
    typeof value.apps === 'object' &&
    value.apps !== null &&
    !Array.isArray(value.apps)
  );
}

function isStorageDocument(value: unknown): value is StorageDocument {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('version' in value) ||
    value.version !== 1 ||
    !('values' in value) ||
    typeof value.values !== 'object' ||
    value.values === null ||
    Array.isArray(value.values)
  ) {
    return false;
  }
  return Object.values(value.values as Record<string, unknown>).every(
    (entry) => typeof entry === 'string',
  );
}

function randomNonce(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class FileMiniAppStore {
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly fs: MiniAppFileSystem = expoMiniAppFileSystem,
    private readonly roots: MiniAppStorageRoots = expoMiniAppStorageRoots,
  ) {}

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(fn);
    this.locks.set(key, current);
    try {
      return await current;
    } finally {
      if (this.locks.get(key) === current) {
        this.locks.delete(key);
      }
    }
  }

  private rootPath(): readonly string[] {
    return [...this.roots.persistent(), ...MINI_APPS_DIRECTORY];
  }

  private registryPath(): readonly string[] {
    return [...this.rootPath(), REGISTRY_FILE];
  }

  private appFilesRoot(appId: string): readonly string[] {
    return [...this.rootPath(), 'apps', safeAppDirectoryName(appId)];
  }

  private appDataRoot(appId: string): readonly string[] {
    return [...this.rootPath(), 'data', safeAppDirectoryName(appId)];
  }

  private appStoragePath(appId: string): readonly string[] {
    return [...this.appDataRoot(appId), STORAGE_FILE];
  }

  private appSavedFilesRoot(appId: string): readonly string[] {
    return [...this.appDataRoot(appId), 'files'];
  }

  private async readJsonWithBackup<T>(
    path: readonly string[],
    guard: (value: unknown) => value is T,
    fallback: T,
    label: string,
  ): Promise<T> {
    const backupPath = [...path.slice(0, -1), `${path[path.length - 1]}${BACKUP_SUFFIX}`];
    const hasPrimary = this.fs.exists(path);
    const hasBackup = this.fs.exists(backupPath);
    if (!hasPrimary && !hasBackup) return fallback;

    if (hasPrimary) {
      const bytes = await this.fs.readBytes(path);
      const parsed = safeParseJson(utf8Decoder.decode(bytes));
      if (parsed.ok && guard(parsed.value)) {
        return parsed.value;
      }
      logger.warn(`${label} is unreadable; attempting backup recovery`);
    }

    if (hasBackup) {
      const backupBytes = await this.fs.readBytes(backupPath);
      const parsedBackup = safeParseJson(utf8Decoder.decode(backupBytes));
      if (parsedBackup.ok && guard(parsedBackup.value)) {
        return parsedBackup.value;
      }
    }

    throw new MiniAppError(
      'Internal',
      `${label} is corrupted and cannot be safely recovered without risking data loss.`,
    );
  }

  private async writeJsonAtomically<T>(
    path: readonly string[],
    payload: T,
    guard: (value: unknown) => value is T,
  ): Promise<void> {
    const dir = path.slice(0, -1);
    const filename = path[path.length - 1]!;
    const backupPath = [...dir, `${filename}${BACKUP_SUFFIX}`];
    const tempPath = [...dir, `${filename}.tmp-${randomNonce()}`];
    this.fs.createDirectory(dir);

    const encoded = utf8Encoder.encode(`${JSON.stringify(payload, null, 2)}\n`);
    await this.fs.writeBytes(tempPath, encoded);

    try {
      if (this.fs.exists(path)) {
        try {
          const previousBytes = await this.fs.readBytes(path);
          const parsedPrevious = safeParseJson(utf8Decoder.decode(previousBytes));
          if (parsedPrevious.ok && guard(parsedPrevious.value)) {
            await this.fs.writeBytes(backupPath, previousBytes);
          }
        } catch {
          // Never overwrite a last-known-good backup with unreadable primary data.
        }
      }
      await this.fs.move(tempPath, path);
    } catch (error) {
      if (this.fs.exists(tempPath)) {
        try {
          this.fs.remove(tempPath);
        } catch {
          // Best-effort cleanup of temp write.
        }
      }
      throw error;
    }
  }

  async readRegistry(): Promise<RegistryDocument> {
    return this.readJsonWithBackup<RegistryDocument>(
      this.registryPath(),
      isRegistryDocument,
      { version: 1, apps: {} },
      'MiniApp registry',
    );
  }

  async listRecords(): Promise<MiniAppRecord[]> {
    const registry = await this.readRegistry();
    return Object.values(registry.apps).sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const aTime = a.lastOpenedAt ?? a.updatedAt;
      const bTime = b.lastOpenedAt ?? b.updatedAt;
      return bTime - aTime;
    });
  }

  async getRecord(appId: string): Promise<MiniAppRecord | null> {
    const registry = await this.readRegistry();
    return registry.apps[appId] ?? null;
  }

  async saveRecord(record: MiniAppRecord): Promise<void> {
    return this.withLock('__registry__', async () => {
      const registry = await this.readRegistry();
      await this.writeJsonAtomically(
        this.registryPath(),
        {
          version: 1,
          apps: { ...registry.apps, [record.id]: record },
        } satisfies RegistryDocument,
        isRegistryDocument,
      );
    });
  }

  async updateRecord(
    appId: string,
    updater: (record: MiniAppRecord) => MiniAppRecord,
  ): Promise<MiniAppRecord> {
    return this.withLock('__registry__', async () => {
      const registry = await this.readRegistry();
      const existing = registry.apps[appId];
      if (!existing) {
        throw new MiniAppError('Unavailable', `MiniApp "${appId}" is not installed.`);
      }
      const next = updater(existing);
      await this.writeJsonAtomically(
        this.registryPath(),
        {
          version: 1,
          apps: { ...registry.apps, [appId]: next },
        } satisfies RegistryDocument,
        isRegistryDocument,
      );
      return next;
    });
  }

  async commitPackageInstall(input: {
    appId: string;
    files: ReadonlyMap<string, Uint8Array>;
    buildRecord: (existing: MiniAppRecord | null) => MiniAppRecord;
    clearExistingData?: boolean;
  }): Promise<MiniAppRecord> {
    const safeDir = safeAppDirectoryName(input.appId);
    const appsRoot = [...this.rootPath(), 'apps'];
    const targetDir = [...appsRoot, safeDir];
    const nonce = randomNonce();
    const stagingDir = [...appsRoot, `${safeDir}.staging-${nonce}`];
    const prevDir = [...appsRoot, `${safeDir}.prev-${nonce}`];

    const record = await this.withLock('__registry__', async () => {
      const registry = await this.readRegistry();
      const existing = registry.apps[input.appId] ?? null;

      this.fs.createDirectory(appsRoot);
      if (this.fs.exists(stagingDir)) this.fs.remove(stagingDir);
      this.fs.createDirectory(stagingDir);

      let movedPrev = false;
      let movedStaging = false;
      try {
        for (const [relativePath, bytes] of input.files) {
          const safe = normalizePackagePath(relativePath);
          if (!safe) {
            throw new MiniAppError('InvalidArgument', `Unsafe package file path: ${relativePath}`);
          }
          const segments = safe.split('/');
          this.fs.createDirectory([...stagingDir, ...segments.slice(0, -1)]);
          await this.fs.writeBytes([...stagingDir, ...segments], bytes);
        }

        if (this.fs.exists(targetDir)) {
          await this.fs.move(targetDir, prevDir);
          movedPrev = true;
        }
        await this.fs.move(stagingDir, targetDir);
        movedStaging = true;

        const nextRecord = input.buildRecord(existing);
        await this.writeJsonAtomically(
          this.registryPath(),
          {
            version: 1,
            apps: { ...registry.apps, [input.appId]: nextRecord },
          } satisfies RegistryDocument,
          isRegistryDocument,
        );
        return { nextRecord, hadExisting: Boolean(existing) };
      } catch (error) {
        if (movedStaging) {
          try {
            if (this.fs.exists(targetDir)) this.fs.remove(targetDir);
          } catch {
            // Best-effort rollback cleanup.
          }
        }
        if (movedPrev) {
          try {
            if (this.fs.exists(prevDir) && !this.fs.exists(targetDir)) {
              await this.fs.move(prevDir, targetDir);
            }
          } catch {
            // Best-effort restore of previous package directory.
          }
        }
        try {
          if (this.fs.exists(stagingDir)) this.fs.remove(stagingDir);
        } catch {
          // Best-effort staging cleanup.
        }
        throw error;
      } finally {
        if (movedPrev && this.fs.exists(prevDir) && this.fs.exists(targetDir)) {
          try {
            this.fs.remove(prevDir);
          } catch {
            // Best-effort cleanup of replaced package directory.
          }
        }
      }
    });

    if (record.hadExisting && input.clearExistingData) {
      await this.clearAppData(input.appId);
    }
    return record.nextRecord;
  }

  async readPackageFile(appId: string, relativePath: string): Promise<Uint8Array | null> {
    const safe = normalizePackagePath(relativePath);
    if (!safe) return null;
    const fullPath = [...this.appFilesRoot(appId), ...safe.split('/')];
    if (!this.fs.exists(fullPath) || this.fs.isDirectory(fullPath)) return null;
    return this.fs.readBytes(fullPath);
  }

  async readAllPackageFiles(appId: string): Promise<Map<string, Uint8Array>> {
    const root = this.appFilesRoot(appId);
    const out = new Map<string, Uint8Array>();
    if (!this.fs.isDirectory(root)) return out;

    const walk = async (prefix: readonly string[]) => {
      const current = [...root, ...prefix];
      for (const name of this.fs.list(current)) {
        const next = [...prefix, name];
        const full = [...root, ...next];
        if (this.fs.isDirectory(full)) {
          await walk(next);
        } else {
          out.set(next.join('/'), await this.fs.readBytes(full));
        }
      }
    };

    await walk([]);
    return out;
  }

  async clearAppData(appId: string): Promise<void> {
    const lockKey = `data:${safeAppDirectoryName(appId)}`;
    return this.withLock(lockKey, async () => {
      const dataRoot = this.appDataRoot(appId);
      if (this.fs.exists(dataRoot)) {
        this.fs.remove(dataRoot);
      }
    });
  }

  async removeApp(appId: string): Promise<void> {
    const safeDir = safeAppDirectoryName(appId);
    await this.withLock('__registry__', async () => {
      await this.withLock(`data:${safeDir}`, async () => {
        const registry = await this.readRegistry();
        if (Object.hasOwn(registry.apps, appId)) {
          const nextApps = { ...registry.apps };
          delete nextApps[appId];
          await this.writeJsonAtomically(
            this.registryPath(),
            {
              version: 1,
              apps: nextApps,
            } satisfies RegistryDocument,
            isRegistryDocument,
          );
        }
        const pkgDir = this.appFilesRoot(appId);
        if (this.fs.exists(pkgDir)) this.fs.remove(pkgDir);
        const dataDir = this.appDataRoot(appId);
        if (this.fs.exists(dataDir)) this.fs.remove(dataDir);
      });
    });
  }

  // --- Per-app KV Storage ---

  private async readStorage(appId: string): Promise<StorageDocument> {
    return this.readJsonWithBackup<StorageDocument>(
      this.appStoragePath(appId),
      isStorageDocument,
      { version: 1, values: {} },
      `MiniApp storage (${appId})`,
    );
  }

  private computeStorageBytes(values: Readonly<Record<string, string>>): number {
    let total = 0;
    for (const [key, value] of Object.entries(values)) {
      total += byteLength(key) + byteLength(value);
    }
    return total;
  }

  async storageGet(appId: string, key: string): Promise<{ value: string | null }> {
    const doc = await this.readStorage(appId);
    return { value: Object.hasOwn(doc.values, key) ? doc.values[key]! : null };
  }

  async storageSet(appId: string, key: string, value: string): Promise<{ ok: true }> {
    if (!key || key.length > MINI_APP_LIMITS.storageKeyMaxLength) {
      throw new MiniAppError(
        'InvalidArgument',
        `Storage key must be 1..${MINI_APP_LIMITS.storageKeyMaxLength} characters.`,
      );
    }
    if (byteLength(value) > MINI_APP_LIMITS.storageValueMaxBytes) {
      throw new MiniAppError('QuotaExceeded', 'Storage value exceeds 1 MiB limit.');
    }
    const lockKey = `data:${safeAppDirectoryName(appId)}`;
    return this.withLock(lockKey, async () => {
      const doc = await this.readStorage(appId);
      const nextValues = { ...doc.values, [key]: value };
      const count = Object.keys(nextValues).length;
      if (count > MINI_APP_LIMITS.storageCountLimit) {
        throw new MiniAppError(
          'QuotaExceeded',
          `Storage key limit (${MINI_APP_LIMITS.storageCountLimit}) exceeded.`,
        );
      }
      const bytes = this.computeStorageBytes(nextValues);
      if (bytes > MINI_APP_LIMITS.storageBytesLimit) {
        throw new MiniAppError('QuotaExceeded', 'Storage quota (5 MiB) exceeded.');
      }
      await this.writeJsonAtomically(
        this.appStoragePath(appId),
        {
          version: 1,
          values: nextValues,
        } satisfies StorageDocument,
        isStorageDocument,
      );
      return { ok: true };
    });
  }

  async storageDelete(appId: string, key: string): Promise<{ ok: true }> {
    const lockKey = `data:${safeAppDirectoryName(appId)}`;
    return this.withLock(lockKey, async () => {
      const doc = await this.readStorage(appId);
      if (!Object.hasOwn(doc.values, key)) return { ok: true };
      const nextValues = { ...doc.values };
      delete nextValues[key];
      await this.writeJsonAtomically(
        this.appStoragePath(appId),
        {
          version: 1,
          values: nextValues,
        } satisfies StorageDocument,
        isStorageDocument,
      );
      return { ok: true };
    });
  }

  async storageKeys(appId: string): Promise<{ keys: string[] }> {
    const doc = await this.readStorage(appId);
    return { keys: Object.keys(doc.values).sort() };
  }

  async storageUsage(appId: string): Promise<{
    bytes: number;
    count: number;
    bytesLimit: number;
    countLimit: number;
  }> {
    const doc = await this.readStorage(appId);
    return {
      bytes: this.computeStorageBytes(doc.values),
      count: Object.keys(doc.values).length,
      bytesLimit: MINI_APP_LIMITS.storageBytesLimit,
      countLimit: MINI_APP_LIMITS.storageCountLimit,
    };
  }

  // --- Per-app Binary Files ---

  async fileSave(appId: string, name: string, bytes: Uint8Array): Promise<{ ok: true }> {
    const safeName = assertSafeAppDataFilename(name);
    if (bytes.byteLength > MINI_APP_LIMITS.fileMaxSingleBytes) {
      throw new MiniAppError('QuotaExceeded', 'File exceeds the 10 MiB per-file limit.');
    }
    const lockKey = `data:${safeAppDirectoryName(appId)}`;
    return this.withLock(lockKey, async () => {
      const usage = await this.fileUsage(appId);
      const targetPath = [...this.appSavedFilesRoot(appId), safeName];
      const existingSize = this.fs.exists(targetPath)
        ? (await this.fs.readBytes(targetPath)).byteLength
        : 0;
      const isNewFile = !this.fs.exists(targetPath);
      if (isNewFile && usage.count + 1 > MINI_APP_LIMITS.fileCountLimit) {
        throw new MiniAppError('QuotaExceeded', 'File count limit (200) exceeded.');
      }
      if (usage.bytes - existingSize + bytes.byteLength > MINI_APP_LIMITS.fileBytesLimit) {
        throw new MiniAppError('QuotaExceeded', 'File storage quota (50 MiB) exceeded.');
      }
      this.fs.createDirectory(this.appSavedFilesRoot(appId));
      await this.fs.writeBytes(targetPath, bytes);
      return { ok: true };
    });
  }

  async fileLoad(appId: string, name: string): Promise<Uint8Array | null> {
    const safeName = assertSafeAppDataFilename(name);
    const targetPath = [...this.appSavedFilesRoot(appId), safeName];
    if (!this.fs.exists(targetPath) || this.fs.isDirectory(targetPath)) return null;
    return this.fs.readBytes(targetPath);
  }

  async fileList(appId: string): Promise<{ names: string[] }> {
    const dir = this.appSavedFilesRoot(appId);
    if (!this.fs.isDirectory(dir)) return { names: [] };
    const names = this.fs
      .list(dir)
      .filter((name) => !this.fs.isDirectory([...dir, name]))
      .sort();
    return { names };
  }

  async fileDelete(appId: string, name: string): Promise<{ ok: true }> {
    const safeName = assertSafeAppDataFilename(name);
    const lockKey = `data:${safeAppDirectoryName(appId)}`;
    return this.withLock(lockKey, async () => {
      const targetPath = [...this.appSavedFilesRoot(appId), safeName];
      if (this.fs.exists(targetPath)) {
        this.fs.remove(targetPath);
      }
      return { ok: true };
    });
  }

  async fileUsage(appId: string): Promise<{
    bytes: number;
    count: number;
    bytesLimit: number;
    countLimit: number;
  }> {
    const dir = this.appSavedFilesRoot(appId);
    if (!this.fs.isDirectory(dir)) {
      return {
        bytes: 0,
        count: 0,
        bytesLimit: MINI_APP_LIMITS.fileBytesLimit,
        countLimit: MINI_APP_LIMITS.fileCountLimit,
      };
    }
    let bytes = 0;
    let count = 0;
    for (const name of this.fs.list(dir)) {
      const full = [...dir, name];
      if (this.fs.isDirectory(full)) continue;
      bytes += (await this.fs.readBytes(full)).byteLength;
      count++;
    }
    return {
      bytes,
      count,
      bytesLimit: MINI_APP_LIMITS.fileBytesLimit,
      countLimit: MINI_APP_LIMITS.fileCountLimit,
    };
  }

  getSavedFileUri(appId: string, name: string): string | null {
    const safeName = assertSafeAppDataFilename(name);
    const targetPath = [...this.appSavedFilesRoot(appId), safeName];
    if (!this.fs.exists(targetPath) || this.fs.isDirectory(targetPath)) return null;
    return this.fs.toUri(targetPath);
  }

  async getUsageSnapshot(appId: string): Promise<MiniAppUsageSnapshot> {
    const [storage, file] = await Promise.all([this.storageUsage(appId), this.fileUsage(appId)]);
    return {
      storageBytes: storage.bytes,
      storageCount: storage.count,
      storageBytesLimit: storage.bytesLimit,
      storageCountLimit: storage.countLimit,
      fileBytes: file.bytes,
      fileCount: file.count,
      fileBytesLimit: file.bytesLimit,
      fileCountLimit: file.countLimit,
    };
  }
}

export const expoMiniAppFileSystem: MiniAppFileSystem = {
  exists: (path) => new File(...path).exists || new Directory(...path).exists,
  isDirectory: (path) => new Directory(...path).exists,
  list: (path) => new Directory(...path).list().map((entry) => entry.name),
  readBytes: (path) => new File(...path).bytes(),
  writeBytes: async (path, bytes) => {
    const file = new File(...path);
    file.write(bytes);
  },
  createDirectory: (path) => {
    const dir = new Directory(...path);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  },
  move: async (from, to) => {
    const dir = new Directory(...from);
    if (dir.exists) {
      dir.move(new Directory(...to));
      return;
    }
    await new File(...from).move(new File(...to), { overwrite: true });
  },
  remove: (path) => {
    const dir = new Directory(...path);
    if (dir.exists) dir.delete();
    else {
      const file = new File(...path);
      if (file.exists) file.delete();
    }
  },
  toUri: (path) => new File(...path).uri,
};

export const expoMiniAppStorageRoots: MiniAppStorageRoots = {
  persistent: () => [storageDirectory().uri],
  cache: () => [Paths.cache.uri],
};

let defaultMiniAppStoreInstance: FileMiniAppStore | undefined;

export function getDefaultMiniAppStore(): FileMiniAppStore {
  return (defaultMiniAppStoreInstance ??= new FileMiniAppStore());
}
