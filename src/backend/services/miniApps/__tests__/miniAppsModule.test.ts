import type { MiniAppChangeEvent } from '@/shared/contracts/miniApps';
import type { FileEntryId } from '@/shared/data/types/file';
import { MINI_APP_MAX_VERSIONS, MiniAppProtocolError } from '@/shared/miniApps';

import { createMiniAppsModule, type MiniAppsFilePort } from '../createMiniAppsModule';
import { createInMemoryMiniAppFileSystem } from '../FileMiniAppStore';

jest.mock('expo-file-system', () => ({
  Directory: jest.fn(),
  File: jest.fn(),
  Paths: { document: { uri: 'file:///documents/' } },
}));

function createHarness() {
  const fs = createInMemoryMiniAppFileSystem();
  let tick = 1_700_000_000_000;
  let seq = 0;
  const mockFiles = new Map<
    string,
    { filename: string; mediaType: string; content: string; libraryId?: string }
  >();

  const files: MiniAppsFilePort = {
    async getLibraryFileId(id) {
      return mockFiles.get(id)?.libraryId ?? null;
    },
    async resolve(id: FileEntryId) {
      const item = mockFiles.get(id);
      if (!item) return null;
      return {
        uri: `file:///mock/${id}`,
        entry: {
          id,
          filename: item.filename,
          mediaType: item.mediaType,
          size: item.content.length,
          provenance: 'generated',
          createdAt: tick,
          updatedAt: tick,
          deletedAt: null,
        } as never,
      };
    },
    async readText(uri: string) {
      const id = uri.replace('file:///mock/', '');
      const item = mockFiles.get(id);
      if (!item) throw new MiniAppProtocolError('not_found', 'Missing mock file');
      return item.content;
    },
  };

  const module = createMiniAppsModule({
    fs,
    rootPath: () => ['file:///documents', 'mini-apps'],
    files,
    now: () => {
      tick += 10;
      return tick;
    },
    createId: () => {
      seq += 1;
      return `id-${seq}`;
    },
  });

  return { fs, module, mockFiles };
}

describe('MiniAppsModule (file-backed integration)', () => {
  test('saves HTML files as Mini Apps, rejects non-HTML files, and resolves by source file', async () => {
    const { module, mockFiles } = createHarness();
    mockFiles.set('file-html-1', {
      filename: 'water-tracker.html',
      mediaType: 'text/html',
      content:
        '<!doctype html><html><head><title>Water Tracker</title></head><body>Hi</body></html>',
    });
    mockFiles.set('file-txt-1', {
      filename: 'notes.txt',
      mediaType: 'text/plain',
      content: 'plain text',
    });

    const saved = await module.saveFromFile({
      fileEntryId: 'file-html-1',
      icon: 'heart-pulse',
      tone: 'teal',
      pinnedToMore: true,
    });

    expect(saved.name).toBe('Water Tracker');
    expect(saved.icon).toBe('heart-pulse');
    expect(saved.tone).toBe('teal');
    expect(saved.pinnedToMore).toBe(true);
    expect(saved.currentVersion).toBe(1);
    expect(saved.sourceFileEntryId).toBe('file-html-1');

    const foundBySource = await module.findBySourceFile('file-html-1');
    expect(foundBySource?.id).toBe(saved.id);

    await expect(module.saveFromFile({ fileEntryId: 'file-txt-1' })).rejects.toMatchObject({
      code: 'invalid_input',
    });
  });

  test('matches file versions by library identity and keeps the chosen app data on HTML updates', async () => {
    const { module, mockFiles } = createHarness();
    const file = { filename: 'counter.html', mediaType: 'text/html', libraryId: 'counter' };
    mockFiles.set('entry-1', { ...file, content: '<p>v1</p>' });
    const original = await module.saveFromFile({ fileEntryId: 'entry-1' });
    await module.mutateData(
      original.id,
      { kind: 'kv.set', key: 'count', value: 25 },
      { actor: 'app' },
    );
    mockFiles.delete('entry-1');
    mockFiles.set('entry-2', { ...file, content: '<p>v2</p>' });
    mockFiles.set('other', { ...file, libraryId: 'other', content: '<p>other</p>' });
    expect(await module.findBySourceFile('other')).toBeNull();
    const matched = await module.findBySourceFile('entry-2');
    expect(matched?.id).toBe(original.id);
    const updated = await module.saveFromFile({
      fileEntryId: 'entry-2',
      existingAppId: matched?.id,
    });
    expect(updated).toMatchObject({
      id: original.id,
      currentVersion: 2,
      sourceFileEntryId: 'entry-2',
      sourceLibraryFileId: 'counter',
    });
    await module.saveHtml({ html: '<p>inline</p>', existingAppId: original.id });
    expect(await module.get(original.id)).toMatchObject({
      html: '<p>inline</p>',
      app: { currentVersion: 3 },
    });
    expect(await module.queryData(original.id, { kind: 'kv.get', key: 'count' })).toMatchObject({
      value: 25,
    });
    expect(await module.list()).toHaveLength(1);
  });

  test('retains only the newest 10 HTML versions and preserves user KV + table data on rollback', async () => {
    const { module } = createHarness();
    const app = await module.saveHtml({
      name: 'Budget',
      html: '<html><body>v1</body></html>',
      summary: 'Initial v1',
    });

    await module.mutateData(
      app.id,
      { kind: 'kv.set', key: 'currency', value: 'USD' },
      { actor: 'app' },
    );
    await module.mutateData(
      app.id,
      {
        kind: 'table.insert',
        table: 'expenses',
        id: 'exp-1',
        data: { title: 'Coffee', amount: 5 },
      },
      { actor: 'app' },
    );

    // Save 11 additional versions (total 12 -> newest 10 retained: v3..v12).
    for (let version = 2; version <= 12; version += 1) {
      await module.saveHtml({
        existingAppId: app.id,
        html: `<html><body>v${version}</body></html>`,
        summary: `Update v${version}`,
      });
    }

    const versions = await module.listVersions(app.id);
    expect(versions).toHaveLength(MINI_APP_MAX_VERSIONS);
    expect(versions.map((v) => v.version)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(await module.getVersionHtml(app.id, 1)).toBeNull();
    expect(await module.getVersionHtml(app.id, 2)).toBeNull();

    // Roll back to v5; creates v13 while keeping user data intact.
    const rolledBack = await module.restoreVersion(app.id, 5);
    expect(rolledBack.currentVersion).toBe(13);

    const detail = await module.get(app.id);
    expect(detail?.html).toBe('<html><body>v5</body></html>');
    expect(detail?.versions).toHaveLength(MINI_APP_MAX_VERSIONS);
    expect(detail?.versions[0]?.restoredFromVersion).toBe(5);

    const kv = await module.queryData(app.id, { kind: 'kv.get', key: 'currency' });
    expect(kv).toEqual({ kind: 'kv.get', key: 'currency', found: true, value: 'USD' });

    const rows = await module.queryData(app.id, { kind: 'table.list', table: 'expenses' });
    expect(rows.kind === 'table.list' && rows.rows).toHaveLength(1);
    expect(rows.kind === 'table.list' && rows.rows[0]?.data).toEqual({
      title: 'Coffee',
      amount: 5,
    });
  });

  test('isolates storage per appId, supports undo and rejects double undo, and handles bridge RPC', async () => {
    const { module } = createHarness();
    const events: MiniAppChangeEvent[] = [];
    const unsubscribe = module.subscribe((event) => events.push(event));
    try {
      const appA = await module.saveHtml({ name: 'App A', html: '<h1>A</h1>' });
      const appB = await module.saveHtml({ name: 'App B', html: '<h1>B</h1>' });

      const setRes = await module.handleBridgeRequest(appA.id, {
        id: 'req-1',
        method: 'kv.set',
        params: { key: 'theme', value: 'compact' },
      });
      expect(setRes.response.ok).toBe(true);

      const getB = await module.handleBridgeRequest(appB.id, {
        id: 'req-2',
        method: 'kv.get',
        params: { key: 'theme' },
      });
      expect(getB.response).toEqual({
        id: 'req-2',
        ok: true,
        result: { kind: 'kv.get', key: 'theme', found: false, value: null },
      });

      const insertResult = await module.mutateData(
        appA.id,
        { kind: 'table.insert', table: 'tasks', id: 't1', data: { title: 'Ship M1', done: false } },
        { actor: 'agent', summary: 'Added Ship M1' },
      );
      expect(insertResult.mutationId).toBeTruthy();

      const undone = await module.undoMutation(appA.id, insertResult.mutationId!, 'user');
      expect(undone.undone).toBe(true);
      expect(undone.summary).toBe('Added Ship M1');

      const afterUndo = await module.queryData(appA.id, {
        kind: 'table.get',
        table: 'tasks',
        id: 't1',
      });
      expect(afterUndo).toEqual({ kind: 'table.get', table: 'tasks', id: 't1', row: null });

      await expect(module.undoMutation(appA.id, insertResult.mutationId!)).rejects.toMatchObject({
        code: 'already_undone',
      });

      const notifyResult = await module.handleBridgeRequest(appA.id, {
        id: 'req-3',
        method: 'notify',
        params: { message: 'Saved!', tone: 'success' },
      });
      expect(notifyResult.response.ok).toBe(true);
      expect(notifyResult.notify).toEqual({ message: 'Saved!', tone: 'success' });

      expect(events.some((e) => e.kind === 'data-mutated' && e.appId === appA.id)).toBe(true);
      expect(events.some((e) => e.kind === 'data-undone' && e.appId === appA.id)).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  test('exports and imports .cherryapp archives including data and removes app directory on delete', async () => {
    const { fs, module } = createHarness();
    const original = await module.saveHtml({
      name: 'Habit Loop',
      description: 'Daily streaks',
      icon: 'list-checks',
      tone: 'green',
      pinnedToMore: true,
      html: '<html><body><h1>Habits</h1></body></html>',
    });
    await module.mutateData(
      original.id,
      { kind: 'kv.set', key: 'streak', value: 7 },
      { actor: 'app' },
    );
    await module.mutateData(
      original.id,
      { kind: 'table.insert', table: 'logs', id: 'day-1', data: { done: true } },
      { actor: 'app' },
    );

    const exported = await module.exportArchive(original.id, { includeData: true });
    expect(exported.filename).toBe('Habit-Loop.cherryapp');

    const imported = await module.importArchive(exported.content);
    expect(imported.id).not.toBe(original.id);
    expect(imported.name).toBe('Habit Loop');
    expect(imported.icon).toBe('list-checks');
    expect(imported.tone).toBe('green');

    const importedKv = await module.queryData(imported.id, { kind: 'kv.get', key: 'streak' });
    expect(importedKv).toEqual({ kind: 'kv.get', key: 'streak', found: true, value: 7 });

    const importedRows = await module.queryData(imported.id, {
      kind: 'table.list',
      table: 'logs',
    });
    expect(importedRows.kind === 'table.list' && importedRows.rows).toHaveLength(1);

    expect(await module.delete(original.id)).toBe(true);
    expect(await module.get(original.id)).toBeNull();
    expect(fs.exists(['file:///documents', 'mini-apps', original.id])).toBe(false);
    expect(await module.get(imported.id)).not.toBeNull();
  });
});
