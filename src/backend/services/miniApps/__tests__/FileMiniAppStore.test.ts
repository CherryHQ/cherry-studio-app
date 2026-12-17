import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  createMiniAppStorageController,
  MINI_APP_MAX_DATA_BYTES,
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
} from '@/shared/miniApps';

import { FileMiniAppStore, type MiniAppFileSystem } from '../FileMiniAppStore';

jest.mock('expo-file-system', () => ({
  Directory: jest.fn(),
  File: jest.fn(),
  Paths: { document: { uri: 'file:///documents/' } },
}));

/** Real temp-directory `MiniAppFileSystem` using Node's atomic temp-file + rename semantics. */
function createNodeTempFileSystem(baseDir: string): MiniAppFileSystem {
  const resolvePath = (segments: readonly string[]) => path.join(baseDir, ...segments);
  return {
    exists: (segments) => fs.existsSync(resolvePath(segments)),
    isDirectory: (segments) => {
      const full = resolvePath(segments);
      return fs.existsSync(full) && fs.statSync(full).isDirectory();
    },
    listDirectories: (segments) => {
      const full = resolvePath(segments);
      if (!fs.existsSync(full)) return [];
      return fs
        .readdirSync(full, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    },
    readText: async (segments) => {
      const full = resolvePath(segments);
      if (!fs.existsSync(full)) return null;
      return fs.promises.readFile(full, 'utf8');
    },
    writeTextAtomic: async (segments, content) => {
      const full = resolvePath(segments);
      const dir = path.dirname(full);
      await fs.promises.mkdir(dir, { recursive: true });
      const temp = path.join(
        dir,
        `.${path.basename(full)}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`,
      );
      try {
        await fs.promises.writeFile(temp, content, 'utf8');
        await fs.promises.rename(temp, full);
      } catch (error) {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
        throw error;
      }
    },
    remove: (segments) => {
      fs.rmSync(resolvePath(segments), { force: true, recursive: true });
    },
  };
}

describe('FileMiniAppStore (filesystem layout, atomicity, and concurrency)', () => {
  function setup() {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cherry-mini-apps-'));
    let tick = 1_700_000_000_000;
    let seq = 0;
    const nodeFs = createNodeTempFileSystem(tempDir);
    const store = new FileMiniAppStore({
      fs: nodeFs,
      rootPath: () => ['mini-apps'],
      now: () => {
        tick += 10;
        return tick;
      },
      createId: () => `item-${++seq}`,
    });
    const storage = createMiniAppStorageController(store.createStorageAdapter());
    const cleanup = () => fs.rmSync(tempDir, { force: true, recursive: true });
    return { tempDir, nodeFs, store, storage, cleanup };
  }

  test('persists manifest.json, versions/v<n>.html, and data.json with zero leftover temp files', async () => {
    const { tempDir, store, storage, cleanup } = setup();
    try {
      const app = await store.saveAppVersion({
        name: 'Habit Loop',
        description: 'Offline tracker',
        html: '<!doctype html><html><body>v1</body></html>',
        pinnedToMore: true,
      });
      await storage.mutate(
        app.id,
        { kind: 'kv.set', key: 'streak', value: 5 },
        { actor: 'app', summary: 'Set streak' },
      );

      const appRoot = path.join(tempDir, 'mini-apps', app.id);
      expect(fs.existsSync(path.join(appRoot, 'manifest.json'))).toBe(true);
      expect(fs.existsSync(path.join(appRoot, 'versions', 'v1.html'))).toBe(true);
      expect(fs.existsSync(path.join(appRoot, 'data.json'))).toBe(true);
      expect(fs.readdirSync(appRoot).filter((name) => name.endsWith('.tmp'))).toEqual([]);
      expect(
        fs.readdirSync(path.join(appRoot, 'versions')).filter((name) => name.endsWith('.tmp')),
      ).toEqual([]);

      const detail = await store.getAppDetail(app.id);
      expect(detail?.html).toBe('<!doctype html><html><body>v1</body></html>');
      expect(detail?.versions).toHaveLength(1);
    } finally {
      cleanup();
    }
  });

  test('serializes concurrent per-app mutations without lost updates and preserves rollback on error', async () => {
    const { tempDir, store, storage, cleanup } = setup();
    try {
      const app = await store.saveAppVersion({
        name: 'Counter',
        html: '<html><body>counter</body></html>',
      });

      await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          storage.mutate(
            app.id,
            {
              kind: 'table.insert',
              table: 'entries',
              id: `row-${index + 1}`,
              data: { index: index + 1 },
            },
            { actor: 'app' },
          ),
        ),
      );

      const listed = await storage.query(app.id, { kind: 'table.list', table: 'entries' });
      expect(listed.kind).toBe('table.list');
      if (listed.kind === 'table.list') {
        expect(listed.total).toBe(12);
      }

      // Failed mutation inside withWrite leaves on-disk data.json untouched.
      const beforeRaw = fs.readFileSync(
        path.join(tempDir, 'mini-apps', app.id, 'data.json'),
        'utf8',
      );
      await expect(
        storage.mutate(
          app.id,
          { kind: 'table.update', table: 'entries', id: 'missing-id', patch: { index: 99 } },
          { actor: 'agent' },
        ),
      ).rejects.toMatchObject({ code: 'not_found' });
      const afterRaw = fs.readFileSync(
        path.join(tempDir, 'mini-apps', app.id, 'data.json'),
        'utf8',
      );
      expect(afterRaw).toBe(beforeRaw);
    } finally {
      cleanup();
    }
  });

  test('prunes evicted version HTML blobs beyond 10, preserves data.json on rollback, and cleans directory on delete', async () => {
    const { tempDir, store, storage, cleanup } = setup();
    try {
      const appA = await store.saveAppVersion({ name: 'App A', html: '<html>v1</html>' });
      const appB = await store.saveAppVersion({ name: 'App B', html: '<html>b1</html>' });

      await storage.mutate(appA.id, { kind: 'kv.set', key: 'goal', value: 8 }, { actor: 'app' });

      for (let v = 2; v <= 12; v += 1) {
        await store.saveAppVersion({
          existingAppId: appA.id,
          html: `<html>v${v}</html>`,
          summary: `Save v${v}`,
        });
      }

      const versionsDir = path.join(tempDir, 'mini-apps', appA.id, 'versions');
      expect(fs.readdirSync(versionsDir).sort()).toHaveLength(MINI_APP_MAX_VERSIONS);
      expect(fs.existsSync(path.join(versionsDir, 'v1.html'))).toBe(false);
      expect(fs.existsSync(path.join(versionsDir, 'v2.html'))).toBe(false);
      expect(fs.existsSync(path.join(versionsDir, 'v12.html'))).toBe(true);

      const restored = await store.restoreVersion(appA.id, 6);
      expect(restored.currentVersion).toBe(13);
      expect((await store.getAppDetail(appA.id))?.html).toBe('<html>v6</html>');
      expect(await storage.query(appA.id, { kind: 'kv.get', key: 'goal' })).toEqual({
        kind: 'kv.get',
        key: 'goal',
        found: true,
        value: 8,
      });

      expect(await store.deleteApp(appA.id)).toBe(true);
      expect(fs.existsSync(path.join(tempDir, 'mini-apps', appA.id))).toBe(false);
      expect(fs.existsSync(path.join(tempDir, 'mini-apps', appB.id, 'manifest.json'))).toBe(true);
    } finally {
      cleanup();
    }
  });

  test('leaves existing manifest intact and cleans up orphaned snapshot if manifest commit fails', async () => {
    const { tempDir, nodeFs, cleanup } = setup();
    try {
      let failNextManifest = false;
      const flakyFs: MiniAppFileSystem = {
        ...nodeFs,
        writeTextAtomic: async (segments, content) => {
          if (failNextManifest && segments.at(-1) === 'manifest.json') {
            throw new Error('Disk full');
          }
          await nodeFs.writeTextAtomic(segments, content);
        },
      };
      let seq = 0;
      const store = new FileMiniAppStore({
        fs: flakyFs,
        rootPath: () => ['mini-apps'],
        createId: () => `app-${++seq}`,
        now: () => 1_700_000_000_000,
      });

      const app = await store.saveAppVersion({ name: 'Safe App', html: '<html>v1</html>' });
      failNextManifest = true;
      await expect(
        store.saveAppVersion({ existingAppId: app.id, html: '<html>v2</html>' }),
      ).rejects.toThrow('Disk full');

      expect(fs.existsSync(path.join(tempDir, 'mini-apps', app.id, 'versions', 'v2.html'))).toBe(
        false,
      );
      const detail = await store.getAppDetail(app.id);
      expect(detail?.app.currentVersion).toBe(1);
      expect(detail?.html).toBe('<html>v1</html>');
      await expect(store.updateMetadata('../escape', { name: 'Bad' })).rejects.toBeInstanceOf(
        MiniAppProtocolError,
      );
    } finally {
      cleanup();
    }
  });

  test('isolates identical app IDs and their data under separate profile roots', async () => {
    const { store, storage, nodeFs, cleanup } = setup();
    try {
      const local = await store.saveAppVersion({ name: 'Personal', html: '<p>local</p>' });
      await storage.mutate(local.id, { kind: 'kv.set', key: 'n', value: 10 }, { actor: 'app' });
      const enterprise = new FileMiniAppStore({
        fs: nodeFs,
        rootPath: () => ['profiles', 'work', 'mini-apps'],
        createId: () => local.id,
      });
      expect(await enterprise.listApps()).toEqual([]);
      const work = await enterprise.saveAppVersion({ name: 'Work', html: '<p>work</p>' });
      const workStorage = createMiniAppStorageController(enterprise.createStorageAdapter());
      expect(await workStorage.query(work.id, { kind: 'kv.get', key: 'n' })).toMatchObject({
        found: false,
      });
      await workStorage.mutate(work.id, { kind: 'kv.set', key: 'n', value: 25 }, { actor: 'app' });
      expect((await store.getAppById(local.id))?.name).toBe('Personal');
      expect(await storage.query(local.id, { kind: 'kv.get', key: 'n' })).toMatchObject({
        value: 10,
      });
    } finally {
      cleanup();
    }
  });

  test.each(['manifest.json', 'data.json'])(
    'recovers %s if replacement fails after removal',
    async (file) => {
      const { store, nodeFs, storage, cleanup } = setup();
      try {
        const app = await store.saveAppVersion({ name: 'Safe', html: '<p>original</p>' });
        const setValue = (value: number) =>
          storage.mutate(app.id, { kind: 'kv.set', key: 'n', value }, { actor: 'app' });
        await setValue(10);
        const path = ['mini-apps', app.id, file];
        const before = await nodeFs.readText(path);
        const write = nodeFs.writeTextAtomic;
        let failBackup = true;
        nodeFs.writeTextAtomic = async (segments, content) => {
          if (failBackup && segments.at(-1) === file + '.bak') throw new Error('Backup failed');
          if (segments.at(-1) === file) {
            nodeFs.remove(segments);
            throw new Error('Move interrupted');
          }
          await write(segments, content);
        };
        const replace = () =>
          file === 'manifest.json'
            ? store.updateMetadata(app.id, { name: 'Changed' })
            : setValue(25);
        await expect(replace()).rejects.toThrow('Backup failed');
        expect(await nodeFs.readText(path)).toBe(before);

        failBackup = false;
        await expect(replace()).rejects.toThrow('Move interrupted');
        expect(await nodeFs.readText([...path.slice(0, -1), file + '.bak'])).toBe(before);
        nodeFs.writeTextAtomic = write;
        expect((await store.getAppDetail(app.id))?.app.name).toBe('Safe');
        expect(await storage.query(app.id, { kind: 'kv.get', key: 'n' })).toMatchObject({
          value: 10,
        });

        await write(path, '{"schemaVersion":1,');
        expect((await store.getAppDetail(app.id))?.app.name).toBe('Safe');
        expect(await storage.query(app.id, { kind: 'kv.get', key: 'n' })).toMatchObject({
          value: 10,
        });
        await expect(replace()).rejects.toMatchObject({ code: 'corrupt_storage' });
        expect(await nodeFs.readText(path)).toBe('{"schemaVersion":1,');

        await write(path, '{"schemaVersion":2}');
        await expect(replace()).rejects.toMatchObject({ code: 'unsupported_schema' });
        expect(await nodeFs.readText(path)).toBe('{"schemaVersion":2}');
        nodeFs.remove(path);
        await replace();
        expect((await store.getAppById(app.id))?.name).toBe(
          file === 'manifest.json' ? 'Changed' : 'Safe',
        );
        expect(await storage.query(app.id, { kind: 'kv.get', key: 'n' })).toMatchObject({
          value: file === 'data.json' ? 25 : 10,
        });
      } finally {
        cleanup();
      }
    },
  );

  test.each(['', '{', '{"schemaVersion":1,"kv":{},"tables":[],"mutations":[]}'])(
    'never replaces damaged data without a backup (%s)',
    async (raw) => {
      const { store, nodeFs, storage, cleanup } = setup();
      try {
        const app = await store.saveAppVersion({ name: 'Safe', html: '<p>original</p>' });
        const path = ['mini-apps', app.id, 'data.json'];
        await nodeFs.writeTextAtomic(path, raw);
        await expect(storage.query(app.id, { kind: 'kv.list' })).rejects.toMatchObject({
          code: 'corrupt_storage',
        });
        await expect(
          storage.mutate(app.id, { kind: 'kv.set', key: 'n', value: 1 }, { actor: 'app' }),
        ).rejects.toMatchObject({ code: 'corrupt_storage' });
        expect(await nodeFs.readText(path)).toBe(raw);
      } finally {
        cleanup();
      }
    },
  );

  test('counts the undo ledger in the UTF-8 budget and rejects the entire write', async () => {
    const { store, nodeFs, storage, cleanup } = setup();
    try {
      const app = await store.saveAppVersion({ name: 'Quota', html: '<p>ok</p>' });
      const value = '水'.repeat(80_000);
      const kv = Object.fromEntries(
        Array.from({ length: Math.floor(MINI_APP_MAX_DATA_BYTES / 240_000) }, (_, i) => [
          String(i),
          value,
        ]),
      );
      await storage.importData(app.id, { kv, tables: {} });
      const path = ['mini-apps', app.id, 'data.json'];
      const before = await nodeFs.readText(path);
      await expect(
        storage.mutate(app.id, { kind: 'kv.set', key: '0', value: value + '!' }, { actor: 'app' }),
      ).rejects.toMatchObject({ code: 'quota_exceeded' });
      expect((await nodeFs.readText(path)) === before).toBe(true);
      expect(await storage.listMutations(app.id)).toEqual([]);

      // Undo moves the deleted value back into KV without keeping a second copy in history.
      await storage.mutate(app.id, { kind: 'kv.delete', key: '0' }, { actor: 'app' });
      await expect(storage.undo(app.id)).resolves.toMatchObject({ undone: true });
      expect(await storage.query(app.id, { kind: 'kv.get', key: '0' })).toMatchObject({ value });
      expect(await storage.listMutations(app.id)).toMatchObject([{ inverse: null }]);
    } finally {
      cleanup();
    }
  });

  test('rejects reserved prototype keys as row ids without mutating table maps', async () => {
    const { store, storage, cleanup } = setup();
    try {
      const app = await store.saveAppVersion({ name: 'Notes', html: '<html>notes</html>' });
      for (const reservedId of ['__proto__', 'constructor', 'prototype']) {
        await expect(
          storage.mutate(
            app.id,
            { kind: 'table.insert', table: 'notes', id: reservedId, data: { title: 'x' } },
            { actor: 'app' },
          ),
        ).rejects.toMatchObject({ code: 'invalid_input' });
      }
      expect(await storage.query(app.id, { kind: 'table.list', table: 'notes' })).toEqual({
        kind: 'table.list',
        table: 'notes',
        rows: [],
        total: 0,
      });
    } finally {
      cleanup();
    }
  });
});
