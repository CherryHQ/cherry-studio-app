import { Directory, File, Paths } from 'expo-file-system';
import { v4 as uuid } from 'uuid';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { MiniAppService } from '@/backend/data/services/MiniAppService';
import { storageDirectory } from '@/backend/data/storage/storagePaths';
import { DURABLE_STORAGE_RESOURCES } from '@/backend/data/storage/storageResources';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  MINI_APP_LIMITS,
  MiniAppError,
  isMiniAppDataFilename,
  normalizePackagePath,
  type MiniAppRecord,
  type MiniAppUsageSnapshot,
} from '@/shared/miniApp';

import { inspectMiniAppFileUri, miniAppContentHash, writeMiniAppZipFile } from './miniAppArchive';

const logger = loggerService.withContext('MiniAppStore');
type Path = readonly string[];

function assertSafeAppDataFilename(name: string) {
  if (!isMiniAppDataFilename(name))
    throw new MiniAppError('InvalidArgument', 'Invalid private filename.');
  return name;
}

const expoMiniAppFileSystem = {
  writePackage: (path: Path, files: ReadonlyMap<string, Uint8Array>) =>
    writeMiniAppZipFile(new File(...path), files),
  readPackage: async (path: Path) => (await inspectMiniAppFileUri(new File(...path).uri)).files,
  size: (path: Path) => new File(...path).size,
  exists: (path: Path) => new File(...path).exists,
  list: (path: Path) => {
    const directory = new Directory(...path);
    return directory.exists
      ? directory
          .list()
          .map((file) => file.name)
          .sort()
      : [];
  },
  mkdir: (path: Path) => new Directory(...path).create({ intermediates: true, idempotent: true }),
  read: (path: Path): Promise<Uint8Array> => new File(...path).bytes(),
  write: async (path: Path, bytes: Uint8Array) => {
    const tempPath = [...path.slice(0, -2), 'staging', uuid()];
    const temp = new File(...tempPath);
    temp.parentDirectory.create({ idempotent: true, intermediates: true });
    try {
      await temp.write(bytes);
      await temp.move(new File(...path), { overwrite: true });
    } finally {
      // A moved Expo File now points at the destination.
      const leftover = new File(...tempPath);
      if (leftover.exists) leftover.delete();
    }
  },
  remove: (path: Path) => {
    const info = Paths.info(...path);
    if (!info.exists) return;
    if (info.isDirectory) new Directory(...path).delete();
    else new File(...path).delete();
  },
  uri: (path: Path) => new File(...path).uri,
};
export type MiniAppFileSystem = typeof expoMiniAppFileSystem;

export class MiniAppStore {
  private readonly writes = new Map<string, Promise<unknown>>();
  private stopped = false;

  constructor(
    private readonly data = new MiniAppService(),
    private readonly fs: MiniAppFileSystem = expoMiniAppFileSystem,
    private readonly root = () => [
      storageDirectory().uri,
      ...DURABLE_STORAGE_RESOURCES.miniApps.segments,
    ],
  ) {}

  get busy() {
    return this.writes.size > 0;
  }
  async dispose() {
    this.stopped = true;
    await Promise.allSettled([...this.writes.values()]);
  }

  private async write<T>(appId: string, operation: () => Promise<T>) {
    storageMutationGate.assertWritable();
    if (this.stopped) throw new MiniAppError('Cancelled', 'MiniApp storage closed.');
    const previous = this.writes.get(appId) ?? Promise.resolve();
    const current = previous.then(operation, operation);
    this.writes.set(appId, current);
    try {
      return await current;
    } finally {
      if (this.writes.get(appId) === current) this.writes.delete(appId);
    }
  }

  private packagePath(key: string) {
    return [...this.root(), 'packages', key + '.miniapp'];
  }
  private dataPath(key: string) {
    return [...this.root(), 'data', key];
  }
  private async directory(appId: string) {
    return this.dataPath((await this.data.requireInstallation(appId)).dataKey);
  }
  private discard(path: Path) {
    try {
      this.fs.remove(path);
    } catch (error) {
      logger.warn('MiniApp resource cleanup failed', error);
    }
  }

  listRecords() {
    return this.data.listRecords();
  }
  getRecord(appId: string) {
    return this.data.getRecord(appId);
  }
  async requireInstallation(appId: string) {
    // Read permissions after any preceding install, revocation or data reset.
    await this.writes.get(appId)?.catch(() => {});
    if (this.stopped) throw new MiniAppError('Cancelled', 'MiniApp storage closed.');
    return this.data.requireInstallation(appId);
  }
  updateRecord(appId: string, updater: (record: MiniAppRecord) => MiniAppRecord) {
    return this.write(
      appId,
      async () => (await this.data.publish(appId, (current) => updater(current!))).next,
    );
  }

  async commitPackageInstall(input: {
    appId: string;
    files: ReadonlyMap<string, Uint8Array>;
    buildRecord: (existing: MiniAppRecord | null) => MiniAppRecord;
    clearExistingData?: boolean;
    expectedContentHash?: string;
  }) {
    return this.write(input.appId, async () => {
      const contentHash = await miniAppContentHash(input.files);
      if (input.expectedContentHash !== undefined && input.expectedContentHash !== contentHash)
        throw new MiniAppError('PermissionDenied', 'Package contents changed since review.');
      const packageKey = uuid();
      const path = this.packagePath(packageKey);
      const clear = input.clearExistingData === true;
      this.fs.mkdir(path.slice(0, -1));
      try {
        await this.fs.writePackage(path, input.files);
        const { next, old } = await this.data.publish(
          input.appId,
          (current) => ({ ...input.buildRecord(current), packageSizeBytes: this.fs.size(path) }),
          { packageKey, contentHash, dataKey: uuid(), clear },
        );
        if (old) {
          this.discard(this.packagePath(old.packageKey));
          if (clear) this.discard(this.dataPath(old.dataKey));
        }
        return next;
      } catch (error) {
        this.discard(path);
        throw error;
      }
    });
  }

  async readAllPackageFiles(appId: string, expectedKey?: string) {
    const { packageKey, contentHash } = await this.data.requireInstallation(appId);
    if (expectedKey && packageKey !== expectedKey)
      throw new MiniAppError('Cancelled', 'The installed app changed.');
    const files = await this.fs.readPackage(this.packagePath(packageKey));
    if ((await miniAppContentHash(files)) !== contentHash)
      throw new MiniAppError('InvalidArgument', 'Package contents changed.');
    return files;
  }
  async readPackageFile(appId: string, path: string, expectedKey?: string) {
    const normalized = normalizePackagePath(path);
    return normalized
      ? ((await this.readAllPackageFiles(appId, expectedKey)).get(normalized) ?? null)
      : null;
  }
  clearAppData(appId: string) {
    return this.write(appId, async () => {
      const current = await this.data.reset(appId, uuid());
      if (current) this.discard(this.dataPath(current.dataKey));
    });
  }
  removeApp(appId: string) {
    return this.write(appId, async () => {
      const current = await this.data.reset(appId);
      if (current) {
        this.discard(this.packagePath(current.packageKey));
        this.discard(this.dataPath(current.dataKey));
      }
    });
  }

  storageSet(appId: string, key: string, value: string) {
    return this.write(appId, () => this.data.storageSet(appId, key, value));
  }
  storageDelete(appId: string, key: string) {
    return this.write(appId, () => this.data.storageDelete(appId, key));
  }
  storageGet(appId: string, key: string) {
    return this.data.storageGet(appId, key);
  }
  storageKeys(appId: string) {
    return this.data.storageKeys(appId);
  }
  storageUsage(appId: string) {
    return this.data.storageUsage(appId);
  }
  readRecords(appId: string, method: string, params: unknown) {
    return this.data.readRecords(appId, method, params);
  }
  writeRecords(appId: string, method: string, params: unknown) {
    return this.write(appId, () => this.data.writeRecords(appId, method, params));
  }

  async fileSave(appId: string, name: string, bytes: Uint8Array) {
    assertSafeAppDataFilename(name);
    if (bytes.length > MINI_APP_LIMITS.fileMaxSingleBytes)
      throw new MiniAppError('QuotaExceeded', 'Private file too large.');
    return this.write(appId, async () => {
      const dir = await this.directory(appId);
      const files = this.fs.list(dir).filter((n) => n !== name);
      if (files.some((n) => n.toLowerCase() === name.toLowerCase()))
        throw new MiniAppError('InvalidArgument', 'Filename differs only in case.');
      const total = files.reduce((sum, n) => sum + this.fs.size([...dir, n]), bytes.length);
      if (files.length >= MINI_APP_LIMITS.fileCountLimit || total > MINI_APP_LIMITS.fileBytesLimit)
        throw new MiniAppError('QuotaExceeded', 'Private file quota exceeded.');
      this.fs.mkdir(dir);
      await this.fs.write([...dir, name], bytes);
      return { ok: true };
    });
  }
  async fileLoad(appId: string, name: string) {
    const path = [...(await this.directory(appId)), assertSafeAppDataFilename(name)];
    return this.fs.exists(path) ? this.fs.read(path) : null;
  }
  async fileList(appId: string) {
    return { names: this.fs.list(await this.directory(appId)) };
  }
  fileDelete(appId: string, name: string) {
    return this.write(appId, async () => {
      this.fs.remove([...(await this.directory(appId)), assertSafeAppDataFilename(name)]);
      return { ok: true };
    });
  }
  async fileUsage(appId: string) {
    const dir = await this.directory(appId);
    const names = this.fs.list(dir);
    return {
      count: names.length,
      bytes: names.reduce((sum, n) => sum + this.fs.size([...dir, n]), 0),
      bytesLimit: MINI_APP_LIMITS.fileBytesLimit,
      countLimit: MINI_APP_LIMITS.fileCountLimit,
    };
  }
  async getSavedFileUri(appId: string, name: string) {
    const path = [...(await this.directory(appId)), assertSafeAppDataFilename(name)];
    return this.fs.exists(path) ? this.fs.uri(path) : null;
  }
  async getUsageSnapshot(appId: string): Promise<MiniAppUsageSnapshot> {
    const [storage, file, records] = await Promise.all([
      this.storageUsage(appId),
      this.fileUsage(appId),
      this.data.recordUsage(appId),
    ]);
    return {
      storageBytes: storage.bytes,
      storageCount: storage.count,
      storageBytesLimit: storage.bytesLimit,
      storageCountLimit: storage.countLimit,
      fileBytes: file.bytes,
      fileCount: file.count,
      fileBytesLimit: file.bytesLimit,
      fileCountLimit: file.countLimit,
      recordBytes: records.bytes,
      recordCount: records.count,
    };
  }
}

export function getDefaultMiniAppStore() {
  return new MiniAppStore();
}
