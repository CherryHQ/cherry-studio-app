import type { MiniAppRecord } from '@/shared/miniApp';

import { createStore } from './_miniAppTestStore';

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
    runtimeKey: 'test',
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

describe('MiniAppStore', () => {
  it('serializes concurrent writes and preserves the current version on a failed database commit', async () => {
    const { store, db } = createStore();
    const appId = 'com.example.counter';
    const install = (value: string) =>
      store.commitPackageInstall({
        appId,
        files: new Map([['index.html', new TextEncoder().encode(value)]]),
        buildRecord: () => sampleRecord(),
      });
    await install('v1');
    await Promise.all([
      store.storageSet(appId, 'theme', 'dark'),
      store.storageSet(appId, 'score', '100'),
    ]);
    db.failWriteTxCommit(new Error('commit failed'));
    await expect(install('v2')).rejects.toThrow('commit failed');
    expect(
      new TextDecoder().decode((await store.readAllPackageFiles(appId)).get('index.html')),
    ).toBe('v1');
    expect(await store.storageKeys(appId)).toEqual({ keys: ['score', 'theme'] });
  });

  it('isolates records, rolls back partial batches and cascades uninstall', async () => {
    const { store, db } = createStore();
    const a = 'com.example.one',
      b = 'com.example.two';
    for (const appId of [a, b])
      await store.commitPackageInstall({
        appId,
        files: new Map(),
        buildRecord: () => sampleRecord(appId),
      });
    const collection = 'bills';
    const { id } = (await store.writeRecords(a, 'db.insert', {
      collection,
      data: { amount: 30 },
    })) as { id: string };
    await expect(
      store.writeRecords(b, 'db.update', { id, collection, data: { amount: 4 } }),
    ).rejects.toMatchObject({ code: 'Unavailable' });
    await expect(
      store.writeRecords(b, 'db.batch', {
        changes: [
          { op: 'insert', collection, data: { amount: 4 } },
          { op: 'delete', collection, id },
        ],
      }),
    ).rejects.toThrow();
    expect(await store.readRecords(b, 'db.count', { collection })).toBe(0);
    expect(
      await store.readRecords(a, 'db.aggregate', { collection, field: 'amount', op: 'sum' }),
    ).toBe(30);
    await store.removeApp(a);
    expect(db.sqlite.prepare('SELECT * FROM mini_app_record').all()).toEqual([]);
  });
  it('persists per-app KV storage and binary files and cleans up on clearData/removeApp', async () => {
    const { store } = createStore();
    await store.commitPackageInstall({
      appId: sampleRecord().id,
      files: new Map(),
      buildRecord: () => sampleRecord(),
    });
    await store.storageSet('com.example.counter', 'count', '42');
    expect(await store.storageGet('com.example.counter', 'count')).toEqual({ value: '42' });
    expect(await store.storageKeys('com.example.counter')).toEqual({ keys: ['count'] });

    const payload = new Uint8Array([1, 2, 3, 4]);
    await store.fileSave('com.example.counter', 'notes.bin', payload);
    expect(await store.fileList('com.example.counter')).toEqual({ names: ['notes.bin'] });
    expect(await store.fileLoad('com.example.counter', 'notes.bin')).toEqual(payload);

    await store.writeRecords('com.example.counter', 'db.insert', {
      collection: 'entries',
      data: { score: 12 },
    });
    const usage = await store.getUsageSnapshot('com.example.counter');
    expect(usage.recordCount).toBe(1);
    expect(usage.storageCount).toBe(1);
    expect(usage.fileCount).toBe(1);
    expect(usage.fileBytes).toBe(4);

    await store.clearAppData('com.example.counter');
    expect(
      await store.readRecords('com.example.counter', 'db.count', { collection: 'entries' }),
    ).toBe(0);
    expect(await store.storageKeys('com.example.counter')).toEqual({ keys: [] });
    expect(await store.fileList('com.example.counter')).toEqual({ names: [] });

    await store.removeApp('com.example.counter');
    expect(await store.getRecord('com.example.counter')).toBeNull();
  });
});

it('uses typed filters and checks collection ownership even for a known record ID', async () => {
  const { store } = createStore();
  const appId = sampleRecord().id;
  await store.commitPackageInstall({ appId, files: new Map(), buildRecord: () => sampleRecord() });
  const collection = 'entries';
  await store.writeRecords(appId, 'db.batch', {
    changes: [
      { op: 'insert', collection, data: { n: 1, ok: true } },
      { op: 'insert', collection, data: { n: 3, ok: true } },
      { op: 'insert', collection, data: { n: 2, ok: 1 } },
    ],
  });
  const page = await store.readRecords(appId, 'db.query', {
    collection,
    where: { ok: true },
    orderBy: { field: 'n', direction: 'desc' },
    limit: 1,
  });
  expect(page).toEqual([expect.objectContaining({ data: { n: 3, ok: true } })]);
  if (!Array.isArray(page)) throw new Error('Expected a page.');
  const id = page[0]!.id;
  await expect(
    store.writeRecords(appId, 'db.delete', { collection: 'other', id }),
  ).rejects.toMatchObject({ code: 'Unavailable' });
  await store.writeRecords(appId, 'db.update', { collection, id, data: { n: 5, ok: true } });
  expect(
    await store.readRecords(appId, 'db.aggregate', {
      collection,
      field: 'n',
      op: 'sum',
      where: { ok: true },
    }),
  ).toBe(6);
  await expect(
    store.readRecords(appId, 'db.query', { collection, appId: 'com.example.other' }),
  ).rejects.toMatchObject({ code: 'InvalidArgument' });
});

it('rejects embedded nulls consistently without overwriting or deleting a prefix key', async () => {
  const { store } = createStore();
  const appId = sampleRecord().id;
  await store.commitPackageInstall({ appId, files: new Map(), buildRecord: () => sampleRecord() });
  await store.storageSet(appId, 'doc', 'keep');
  const invalid = { code: 'InvalidArgument' };
  await expect(store.storageSet(appId, 'doc\0a', 'overwrite')).rejects.toMatchObject(invalid);
  await expect(store.storageSet(appId, 'doc', 'cut\0off')).rejects.toMatchObject(invalid);
  await expect(store.storageGet(appId, 'doc\0b')).rejects.toMatchObject(invalid);
  await expect(store.storageDelete(appId, 'doc\0b')).rejects.toMatchObject(invalid);
  expect(await store.storageGet(appId, 'doc')).toEqual({ value: 'keep' });
});

it('keeps transcription input stable across overwrites and cleans up on failure', async () => {
  const { store, files } = createStore();
  const appId = sampleRecord().id;
  const record = await store.commitPackageInstall({
    appId,
    files: new Map(),
    buildRecord: () => sampleRecord(),
  });
  const name = 'current.m4a';
  const original = new Uint8Array([1, 2]);
  const replacement = new Uint8Array([3, 4]);
  await store.fileSave(appId, name, original);
  await expect(
    store.withFileSnapshot(record, name, new AbortController().signal, async (uri) => {
      await store.fileSave(appId, name, replacement);
      expect(files.get(uri)).toEqual(original);
      throw new Error('interrupted');
    }),
  ).rejects.toThrow('interrupted');
  expect(await store.fileLoad(appId, name)).toEqual(replacement);
  expect([...files.keys()].some((key) => key.includes('/staging/'))).toBe(false);
});
