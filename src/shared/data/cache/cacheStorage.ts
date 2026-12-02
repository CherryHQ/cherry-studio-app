export interface CacheStorage {
  delete(key: string): void;
  getAllKeys(): string[];
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
}

/** Exposes the subset of a key-value store used by both cache owners. */
export function adaptCacheStorage(
  storage: Omit<CacheStorage, 'delete'> & { remove(key: string): void },
): CacheStorage {
  return {
    delete: (key) => {
      storage.remove(key);
    },
    getAllKeys: () => storage.getAllKeys(),
    getString: (key) => storage.getString(key),
    set: (key, value) => storage.set(key, value),
  };
}

export function createInMemoryCacheStorage(): CacheStorage {
  const values = new Map<string, string>();
  return {
    delete: (key) => {
      values.delete(key);
    },
    getAllKeys: () => [...values.keys()],
    getString: (key) => values.get(key),
    set: (key, value) => {
      values.set(key, value);
    },
  };
}
