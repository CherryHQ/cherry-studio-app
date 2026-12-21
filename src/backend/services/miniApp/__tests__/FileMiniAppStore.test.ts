import type { MiniAppRecord } from '@/shared/miniApp';

import { FileMiniAppStore, type MiniAppFileSystem } from '../FileMiniAppStore';

function createMemoryFs(): { fs: MiniAppFileSystem; files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>(['file:///persistent', 'file:///cache']);
  const key = (path: readonly string[]) => path.join('/');

  const fs: MiniAppFileSystem = {
    exists: (path) => files.has(key(path)) || dirs.has(key(path)),
    isDirectory: (path) => dirs.has(key(path)),
    list: (path) => {
      const prefix = `${key(path)}/`;
      const names = new Set<string>();
      for (const k of [...files.keys(), ...dirs.values()]) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const seg = rest.split('/')[0];
        if (seg) names.add(seg);
      }
      return [...names];
    },
    readBytes: async (path) => {
      const data = files.get(key(path));
      if (!data) throw new Error(`ENOENT: ${key(path)}`);
      return data.slice();
    },
    writeBytes: async (path, bytes) => {
      files.set(key(path), bytes.slice());
    },
    createDirectory: (path) => {
      let current = '';
      for (const segment of path) {
        current = current ? `${current}/${segment}` : segment;
        dirs.add(current);
      }
    },
    remove: (path) => {
      const target = key(path);
      files.delete(target);
      dirs.delete(target);
      const prefix = `${target}/`;
      for (const k of [...files.keys()]) {
        if (k.startsWith(prefix)) files.delete(k);
      }
      for (const d of [...dirs.values()]) {
        if (d.startsWith(prefix)) dirs.delete(d);
      }
    },
    toUri: (path) => key(path),
  };

  return { fs, files };
}

function sampleRecord(id = 'com.example.counter'): MiniAppRecord {
  return {
    id,
    manifest: {
      id,
      name: 'Counter',
      description: 'Counter app',
      version: '1.0.0',
      entry: 'index.html',
      permissions: ['storage.*'],
    },
    requiredPermissions: ['storage.get', 'storage.set', 'storage.delete', 'storage.keys'],
    optionalPermissions: [],
    grantedPermissions: ['storage.get', 'storage.set', 'storage.delete', 'storage.keys'],
    networkHosts: [],
    modelSlots: {},
    pinned: false,
    source: { kind: 'file' },
    packageSizeBytes: 512,
    installedAt: 1000,
    updatedAt: 1000,
    lastOpenedAt: null,
  };
}

describe('FileMiniAppStore', () => {
  it('writes backup copies and recovers from a corrupted primary registry', async () => {
    const { fs, files } = createMemoryFs();
    const store = new FileMiniAppStore(fs, {
      persistent: () => ['file:///persistent'],
      cache: () => ['file:///cache'],
    });

    await store.saveRecord(sampleRecord('com.example.one'));
    await store.saveRecord(sampleRecord('com.example.two'));

    // Corrupt primary registry; .bak still holds com.example.one.
    files.set(
      'file:///persistent/Data/MiniApps/registry.json',
      new TextEncoder().encode('{broken'),
    );
    const recovered = await store.listRecords();
    expect(recovered.map((r) => r.id)).toEqual(['com.example.one']);

    // Corrupt both primary and backup; must throw rather than silently resetting.
    files.set(
      'file:///persistent/Data/MiniApps/registry.json.bak',
      new TextEncoder().encode('{also-broken'),
    );
    await expect(store.listRecords()).rejects.toThrow(/corrupted/i);
  });

  it('persists per-app KV storage and binary files and cleans up on clearData/removeApp', async () => {
    const { fs } = createMemoryFs();
    const store = new FileMiniAppStore(fs, {
      persistent: () => ['file:///persistent'],
      cache: () => ['file:///cache'],
    });

    await store.saveRecord(sampleRecord());
    await store.storageSet('com.example.counter', 'count', '42');
    expect(await store.storageGet('com.example.counter', 'count')).toEqual({ value: '42' });
    expect(await store.storageKeys('com.example.counter')).toEqual({ keys: ['count'] });

    const payload = new Uint8Array([1, 2, 3, 4]);
    await store.fileSave('com.example.counter', 'notes.bin', payload);
    expect(await store.fileList('com.example.counter')).toEqual({ names: ['notes.bin'] });
    expect(await store.fileLoad('com.example.counter', 'notes.bin')).toEqual(payload);

    const usage = await store.getUsageSnapshot('com.example.counter');
    expect(usage.storageCount).toBe(1);
    expect(usage.fileCount).toBe(1);
    expect(usage.fileBytes).toBe(4);

    await store.clearAppData('com.example.counter');
    expect(await store.storageKeys('com.example.counter')).toEqual({ keys: [] });
    expect(await store.fileList('com.example.counter')).toEqual({ names: [] });

    await store.removeApp('com.example.counter');
    expect(await store.getRecord('com.example.counter')).toBeNull();
  });
});
