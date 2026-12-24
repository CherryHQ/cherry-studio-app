import { DatabaseSync } from 'node:sqlite';

import { zipSync, unzipSync } from 'fflate';

import { createTestDb } from '@/backend/data/services/__tests__/_testDb';
import { MiniAppService } from '@/backend/data/services/MiniAppService';
import type { Provider } from '@/shared/data/types/provider';

import { MiniAppStore, type MiniAppFileSystem } from '../MiniAppStore';

export const enabledModelAccess = {
  getProvider: async (id: string) => ({ id, isEnabled: true }) as Provider,
  isModelSupported: () => true,
};

export function createStore() {
  const db = createTestDb(new DatabaseSync(':memory:'));
  const files = new Map<string, Uint8Array>();
  const key = (path: readonly string[]) => path.join('/');
  const fs: MiniAppFileSystem = {
    mkdir: () => {},
    exists: (p) => files.has(key(p)),
    uri: key,
    copy: async (from, to) => {
      files.set(key(to), files.get(key(from))!.slice());
    },
    size: (p) => files.get(key(p))!.length,
    read: async (p) => files.get(key(p))!,
    write: async (p, data) => {
      files.set(key(p), data);
    },
    readPackage: async (p) => new Map(Object.entries(unzipSync(files.get(key(p))!))),
    writePackage: async (p, map) => {
      files.set(key(p), zipSync(Object.fromEntries(map)));
    },
    list: (p) =>
      [...files.keys()]
        .filter((n) => n.startsWith(key(p) + '/'))
        .map((n) => n.slice(key(p).length + 1)),
    remove: (p) => {
      for (const n of files.keys()) if (n === key(p) || n.startsWith(key(p) + '/')) files.delete(n);
    },
  };
  return {
    store: new MiniAppStore(new MiniAppService(() => db.dbService), fs, () => ['test']),
    db,
    files,
  };
}
