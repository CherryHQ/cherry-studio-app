import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { drizzle } from 'drizzle-orm/sqlite-proxy';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import type { Database, DbService } from '@/backend/data/db/DbService';
import { schema } from '@/backend/data/db/schemas';
import type { FileEntryId } from '@/shared/data/types/file';
import type { PaintingFiles } from '@/shared/data/types/painting';

import { PaintingService } from '../painting';

jest.mock('uuid', () => ({
  v4: () => jest.requireActual('node:crypto').randomUUID(),
  v7: jest.fn(() => '00000000-0000-7000-8000-000000000001'),
}));

jest.mock('../utils/orderKey', () => ({
  computeNewOrderKey: jest.fn(async () => 'Zz'),
  insertWithOrderKey: jest.fn(),
}));

type MigrationJournal = { entries: { tag: string }[] };

describe('PaintingService integration', () => {
  let sqlite: DatabaseSync;
  let service: PaintingService;
  let database: Database;
  let withReadSpy: jest.Mock;

  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON');
    applyMigrations(sqlite);
    database = drizzle(
      async (sql, params, method) => {
        const statement = sqlite.prepare(sql);
        if (method === 'run') {
          statement.run(...params);
          return { rows: [] };
        }
        if (method === 'get') {
          const row = statement.get(...params) as Record<string, unknown> | undefined;
          return { rows: row ? Object.values(row) : [] };
        }
        const rows = statement.all(...params) as Record<string, unknown>[];
        return { rows: rows.map((row) => Object.values(row)) };
      },
      undefined as never,
      { casing: 'snake_case', schema },
    ) as unknown as Database;
    const sqliteReader = {
      getAllAsync: async (querySql: string, params: SQLInputValue[]) =>
        sqlite.prepare(querySql).all(...params),
    };
    withReadSpy = jest.fn(async <T>(callback: (reader: typeof sqliteReader) => Promise<T>) =>
      callback(sqliteReader),
    );
    const dbService = {
      getSqlite: () => sqliteReader,
      withRead: withReadSpy,
      withWriteTx: async <T>(callback: (tx: Database) => Promise<T>) => {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const result = await callback(database);
          sqlite.exec('COMMIT');
          return result;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    } as unknown as DbService;
    // Data services resolve `DbService` from `application`, so the fake is
    // installed as a host override instead of being passed to constructors.
    await installTestHost({ DbService: dbService });
    service = new PaintingService();
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
  });

  it('pages boards by their latest change, each with its count and newest receipts', async () => {
    insertPainting(sqlite, 'busy-1', 'a0', 1, { input: [], output: ['busy-1-out'] }, 'board-busy');
    insertPainting(sqlite, 'busy-2', 'a1', 2, { input: [], output: [] }, 'board-busy');
    insertPainting(sqlite, 'busy-3', 'a2', 3, { input: [], output: ['busy-3-out'] }, 'board-busy');
    insertPainting(sqlite, 'busy-4', 'a3', 4, { input: [], output: ['busy-4-out'] }, 'board-busy');
    insertPainting(
      sqlite,
      'busy-5',
      'a6',
      7,
      { input: [], output: ['busy-5-a', 'busy-5-b'] },
      'board-busy',
    );
    insertPainting(sqlite, 'quiet-1', 'a4', 5, { input: [], output: ['quiet-out'] }, 'board-quiet');
    insertPainting(sqlite, 'old-1', 'a5', 6, { input: [], output: [] }, 'board-old');
    touchBoard(sqlite, 'board-busy', 30);
    touchBoard(sqlite, 'board-quiet', 20);
    touchBoard(sqlite, 'board-old', 10);

    const firstPage = await service.listBoardsByCursor({ limit: 2 });
    const secondPage = await service.listBoardsByCursor({
      cursor: firstPage.nextCursor,
      limit: 2,
    });

    expect(firstPage.items.map((summary) => summary.board.id)).toEqual([
      'board-busy',
      'board-quiet',
    ]);
    expect(firstPage.items[0]).toMatchObject({ imageCount: 5, paintingCount: 5 });
    expect(firstPage.items[0].recentPaintings.map(({ id }) => id)).toEqual([
      'busy-5',
      'busy-4',
      'busy-3',
      'busy-2',
    ]);
    expect(firstPage.items[0].recentPaintings[3].files).toEqual({ input: [], output: [] });
    expect(firstPage.items[1]).toMatchObject({ imageCount: 1, paintingCount: 1 });
    expect(secondPage.items[0]).toMatchObject({ imageCount: 0, paintingCount: 1 });
    expect(secondPage.items.map((summary) => summary.board.id)).toEqual(['board-old']);
    expect(secondPage.nextCursor).toBeUndefined();
  });

  it('rejects a malformed board cursor', async () => {
    await expect(service.listBoardsByCursor({ cursor: 'not-json' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('routes board gallery reads through DbService.withRead and handles empty or malformed painting files', async () => {
    await expect(service.listBoardsByCursor()).resolves.toEqual({ items: [] });
    expect(withReadSpy).toHaveBeenCalledTimes(1);

    // Insert a board with no creations, corrupt files/params/annotations JSON, and valid slots/recipe rows.
    sqlite
      .prepare(
        `INSERT INTO creation_board (id, title, created_at, updated_at)
         VALUES ('board-empty', 'Empty', 10, 40),
                ('board-corrupt', 'Corrupt', 10, 30),
                ('board-legacy', 'Legacy', 10, 20),
                ('board-rich', 'Rich', 10, 10)`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO painting_node
         (id, board_id, kind, provider_id, model_id, mode, prompt, params, annotations, order_key, created_at, updated_at, files)
         VALUES
           ('p-corrupt', 'board-corrupt', 'image', 'provider', 'provider::model', NULL, 'p', 'not-json', '["bad"]', 'a0', 1, 1, 'not-valid-json'),
           ('p-legacy-array', 'board-legacy', 'image', 'provider', 'provider::model', NULL, 'p', '[]', '{"wrong":1}', 'a1', 2, 2, '["old"]'),
           ('p-legacy-null', 'board-legacy', 'image', 'provider', 'provider::model', NULL, 'p', '{}', NULL, 'a2', 3, 3, '{"input":null,"output":null}'),
           ('p-rich', 'board-rich', 'video', 'provider', 'provider::video', 'generate', 'animate', '{"duration":"5s"}', '{"generalDraft":"Edit","items":[{"id":1,"text":"Hat","x":0.5,"y":0.4}]}', 'a3', 4, 4, '{"input":["in-1"],"output":["rich-out"],"slots":{"firstFrame":"in-1"}}')`,
      )
      .run();

    const page = await service.listBoardsByCursor({ limit: 10 });
    expect(page.items.map((item) => item.board.id)).toEqual([
      'board-empty',
      'board-corrupt',
      'board-legacy',
      'board-rich',
    ]);
    expect(page.items[0]).toMatchObject({ imageCount: 0, paintingCount: 0, recentPaintings: [] });
    expect(page.items[1]).toMatchObject({ imageCount: 0, paintingCount: 1 });
    expect(page.items[1].recentPaintings[0]).toMatchObject({
      annotations: null,
      files: { input: [], output: [] },
      params: {},
    });
    expect(page.items[2]).toMatchObject({ imageCount: 0, paintingCount: 2 });
    expect(page.items[2].recentPaintings.map((p) => p.files)).toEqual([
      { input: [], output: [] },
      { input: [], output: [] },
    ]);
    expect(page.items[2].recentPaintings[1]).toMatchObject({
      annotations: null,
      params: {},
    });
    expect(page.items[3]).toMatchObject({ imageCount: 1, paintingCount: 1 });
    expect(page.items[3].recentPaintings[0]).toMatchObject({
      annotations: { generalDraft: 'Edit', items: [{ id: 1, text: 'Hat', x: 0.5, y: 0.4 }] },
      files: { input: ['in-1'], output: ['rich-out'], slots: { firstFrame: 'in-1' } },
      kind: 'video',
      mode: 'generate',
      params: { duration: '5s' },
    });

    // Malformed rows must not break output-file lookups or board/item reads either.
    await expect(service.findByOutputFile('rich-out')).resolves.toMatchObject({
      annotations: { generalDraft: 'Edit', items: [{ id: 1, text: 'Hat', x: 0.5, y: 0.4 }] },
      files: { input: ['in-1'], output: ['rich-out'], slots: { firstFrame: 'in-1' } },
      id: 'p-rich',
      params: { duration: '5s' },
    });
    await expect(service.getById('p-rich')).resolves.toMatchObject({ id: 'p-rich' });
    await expect(service.listByBoard('board-corrupt')).resolves.toHaveLength(1);
    expect(withReadSpy).toHaveBeenCalledTimes(5);
  });

  it('attaches generated outputs atomically without changing the original receipt', async () => {
    insertPainting(sqlite, 'painting-original', 'a0', 1, {
      input: [],
      output: ['original-output'],
    });
    insertPainting(sqlite, 'painting-regenerated', 'Zz', 2, {
      input: ['regenerated-input'],
      output: [],
    });
    const regeneratedFileId = '00000000-0000-7000-8000-000000000002';
    insertFile(sqlite, regeneratedFileId, 2);
    insertFile(sqlite, 'regenerated-input', 1);

    const regenerated = await service.replaceOutputs('painting-regenerated', [regeneratedFileId]);

    await expect(service.getById('painting-original')).resolves.toEqual(
      expect.objectContaining({ files: { input: [], output: ['original-output'] } }),
    );
    // Only `output` is rewritten; the inputs the attempt started from survive.
    expect(regenerated.files).toEqual({
      input: ['regenerated-input'],
      output: [regeneratedFileId],
    });
  });

  it('refuses to attach an output whose file entry does not exist', async () => {
    insertPainting(sqlite, 'painting-pending', 'a0', 1);

    await expect(
      service.replaceOutputs('painting-pending', ['never-stored' as FileEntryId]),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    expect(readPaintingFiles(sqlite, 'painting-pending')).toEqual({ input: [], output: [] });
  });

  it('rejects empty outputFileIds when updating outputs of an existing painting', async () => {
    insertPainting(sqlite, 'painting-empty-outputs', 'a0', 1);

    await expect(service.replaceOutputs('painting-empty-outputs', [])).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });

    await expect(service.getById('painting-empty-outputs')).resolves.toMatchObject({
      files: { input: [], output: [] },
      status: null,
    });
  });

  it('rejects trashed file entries in assertCreationFilesTx on output and receipt writes', async () => {
    insertPainting(sqlite, 'painting-trashed-ref', 'a0', 1);
    insertFile(sqlite, 'trashed-file', 1);
    sqlite.prepare('UPDATE file_entry SET deleted_at = 50 WHERE id = ?').run('trashed-file');

    await expect(
      service.replaceOutputs('painting-trashed-ref', ['trashed-file' as FileEntryId]),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      service.createTx(database, {
        inputFileIds: ['trashed-file' as FileEntryId],
        modelId: 'model-1',
        prompt: 'draw',
        providerId: 'provider',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects missing boardId in createTx with NOT_FOUND before inserting creation', async () => {
    const { insertWithOrderKey } = jest.requireMock('../utils/orderKey') as {
      insertWithOrderKey: jest.Mock;
    };
    insertWithOrderKey.mockClear();

    await expect(
      service.createTx(database, {
        boardId: 'missing-board',
        modelId: 'model-1',
        prompt: 'draw',
        providerId: 'provider',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    expect(insertWithOrderKey).not.toHaveBeenCalled();
  });

  it('rejects an expired attempt after the receipt has been reused', async () => {
    insertPainting(sqlite, 'painting-retry', 'a0', 1);
    insertFile(sqlite, 'stale-output', 1);
    await service.resetForRetryTx(database, 'painting-retry', {
      inputFileIds: [],
      modelId: 'model-2',
      prompt: 'new prompt',
      providerId: 'provider',
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      service.replaceOutputs('painting-retry', ['stale-output' as FileEntryId], controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(service.getById('painting-retry')).resolves.toMatchObject({
      prompt: 'new prompt',
      files: { input: [], output: [] },
    });
  });

  it('rolls back output references when cancellation arrives during the database update', async () => {
    insertPainting(sqlite, 'painting-pending', 'a0', 1);
    insertFile(sqlite, 'late-output', 1);
    const controller = new AbortController();
    const update = database.update.bind(database);
    const spy = jest.spyOn(database, 'update').mockImplementationOnce((...args) => {
      controller.abort();
      return update(...args);
    });
    try {
      await expect(
        service.replaceOutputs(
          'painting-pending',
          ['late-output' as FileEntryId],
          controller.signal,
        ),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(readPaintingFiles(sqlite, 'painting-pending')).toEqual({ input: [], output: [] });
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps missing file slots on a legacy board without a normalized receipt', async () => {
    insertPainting(sqlite, 'painting-orphaned', 'a0', 1, {
      input: ['kept-input'],
      output: ['removed-output'],
    });
    insertFile(sqlite, 'kept-input', 1);
    insertFile(sqlite, 'removed-output', 1);

    sqlite.prepare('DELETE FROM file_entry WHERE id = ?').run('removed-output');

    // Unresolvable legacy snapshots have no receipt and retain missing-file placeholders.
    await expect(service.getById('painting-orphaned')).resolves.toMatchObject({
      files: { input: ['kept-input'], output: ['removed-output'] },
    });
  });

  it('finds the painting that produced a file, and nothing for files it only used', async () => {
    insertPainting(sqlite, 'painting-source', 'a0', 1, { input: [], output: ['source-output'] });
    insertPainting(sqlite, 'painting-edit', 'a1', 2, {
      input: ['source-output'],
      output: ['edit-output-1', 'edit-output-2'],
    });

    await expect(service.findByOutputFile('edit-output-2')).resolves.toMatchObject({
      id: 'painting-edit',
    });
    await expect(service.findByOutputFile('source-output')).resolves.toMatchObject({
      id: 'painting-source',
    });
    await expect(service.findByOutputFile('imported-photo')).resolves.toBeNull();
  });

  it('lists only the paintings of one board, oldest first', async () => {
    insertPainting(sqlite, 'painting-late', 'a0', 3, undefined, 'board-shared');
    insertPainting(sqlite, 'painting-early', 'a1', 1, undefined, 'board-shared');
    insertPainting(sqlite, 'painting-elsewhere', 'a2', 2);

    await expect(
      service.listByBoard('board-shared').then((paintings) => paintings.map(({ id }) => id)),
    ).resolves.toEqual(['painting-early', 'painting-late']);
  });

  it('removes a board once its last painting is deleted, but keeps boards that still hold some', async () => {
    insertPainting(sqlite, 'painting-a', 'a0', 1, undefined, 'board-shared');
    insertPainting(sqlite, 'painting-b', 'a1', 2, undefined, 'board-shared');
    insertPainting(sqlite, 'painting-alone', 'a2', 3, undefined, 'board-alone');

    await service.deleteMany(['painting-a', 'painting-alone']);

    expect(boardIds(sqlite)).toEqual(['board-shared']);
    await service.deleteMany(['painting-b']);
    expect(boardIds(sqlite)).toEqual([]);
  });

  it('deletes a board with all of its paintings while leaving their files in the library', async () => {
    insertPainting(
      sqlite,
      'painting-a',
      'a0',
      1,
      { input: [], output: ['a-output'] },
      'board-gone',
    );
    insertPainting(sqlite, 'painting-b', 'a1', 2, undefined, 'board-gone');
    insertPainting(sqlite, 'painting-kept', 'a2', 3, undefined, 'board-kept');
    insertFile(sqlite, 'a-output', 1);

    await service.deleteBoard('board-gone');

    expect(sqlite.prepare('SELECT id FROM painting_node').all()).toEqual([{ id: 'painting-kept' }]);
    expect(sqlite.prepare('SELECT id FROM file_entry').all()).toEqual([{ id: 'a-output' }]);
    await expect(service.deleteBoard('board-gone')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('renames a board and remembers its focused painting, rejecting blank titles', async () => {
    insertPainting(sqlite, 'painting-a', 'a0', 100, undefined, 'board-1');
    touchBoard(sqlite, 'board-1', 100);

    const focused = await service.updateBoard('board-1', { focusPaintingId: 'painting-a' });
    expect(focused).toMatchObject({ focusPaintingId: 'painting-a', id: 'board-1' });
    expect(new Date(focused.updatedAt).getTime()).toBe(100);

    const renamed = await service.updateBoard('board-1', {
      focusPaintingId: 'painting-a',
      title: '  Sunset cat  ',
    });
    expect(renamed).toMatchObject({
      focusPaintingId: 'painting-a',
      id: 'board-1',
      title: 'Sunset cat',
    });
    expect(new Date(renamed.updatedAt).getTime()).toBeGreaterThan(100);

    await expect(service.updateBoard('board-1', { title: '   ' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(service.getBoard('board-1')).resolves.toMatchObject({ title: 'Sunset cat' });
    await expect(service.updateBoard('missing', { title: 'x' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('deletes a painting without touching its files', async () => {
    insertPainting(sqlite, 'painting-delete', 'a0', 1, { input: [], output: ['delete-output'] });
    insertFile(sqlite, 'delete-output', 1);

    await service.delete('painting-delete');

    expect(sqlite.prepare('SELECT COUNT(*) AS count FROM painting_node').get()).toEqual({
      count: 0,
    });
    expect(sqlite.prepare('SELECT id FROM file_entry').all()).toEqual([{ id: 'delete-output' }]);
  });

  it('reports a missing painting when delete returns no row', async () => {
    await expect(service.delete('missing-painting')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('deletes multiple paintings and ignores duplicate ids', async () => {
    insertPainting(sqlite, 'painting-a', 'a0', 1, { input: [], output: ['a-output'] });
    insertPainting(sqlite, 'painting-b', 'a1', 2, { input: [], output: ['b-output'] });
    insertPainting(sqlite, 'painting-kept', 'a2', 3, { input: [], output: ['kept-output'] });

    await service.deleteMany(['painting-a', 'painting-b', 'painting-a']);

    expect(sqlite.prepare('SELECT id FROM painting_node').all()).toEqual([{ id: 'painting-kept' }]);
    expect(readPaintingFiles(sqlite, 'painting-kept')).toEqual({
      input: [],
      output: ['kept-output'],
    });
  });

  it('rolls back the batch when any selected painting is missing', async () => {
    insertPainting(sqlite, 'painting-existing', 'a0', 1, {
      input: [],
      output: ['existing-output'],
    });

    await expect(
      service.deleteMany(['painting-existing', 'missing-painting']),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    expect(readPaintingFiles(sqlite, 'painting-existing')).toEqual({
      input: [],
      output: ['existing-output'],
    });
  });

  it('does nothing when deleteMany receives no ids', async () => {
    insertPainting(sqlite, 'painting-kept', 'a0', 1);

    await service.deleteMany([]);

    expect(sqlite.prepare('SELECT COUNT(*) AS count FROM painting_node').get()).toEqual({
      count: 1,
    });
  });

  it('reuses an interrupted receipt: keeps its id, swaps inputs and recipe, moves it to the head', async () => {
    insertPainting(sqlite, 'painting-retry', 'a5', 1, { input: ['stale-input'], output: [] });
    sqlite.prepare(`UPDATE painting_node SET status = 'failed' WHERE id = 'painting-retry'`).run();
    insertFile(sqlite, 'fresh-input', 2);

    const retried = await service.resetForRetryTx(database, 'painting-retry', {
      annotations: { generalDraft: 'Whole', items: [{ id: 1, text: 'Pin', x: 0.2, y: 0.3 }] },
      inputFileIds: ['fresh-input' as FileEntryId],
      kind: 'image',
      mode: 'edit',
      modelId: 'model-2',
      params: { aspectRatio: '16:9' },
      prompt: 'retry prompt',
      providerId: 'provider',
    });

    expect(retried).toMatchObject({
      annotations: { generalDraft: 'Whole', items: [{ id: 1, text: 'Pin', x: 0.2, y: 0.3 }] },
      files: { input: ['fresh-input'], output: [] },
      id: 'painting-retry',
      kind: 'image',
      mode: 'edit',
      modelId: 'provider::model-2',
      orderKey: 'Zz',
      params: { aspectRatio: '16:9' },
      prompt: 'retry prompt',
      status: null,
    });
    expect(readPaintingFiles(sqlite, 'painting-retry')).toEqual({
      input: ['fresh-input'],
      output: [],
    });
  });

  it('persists creation recipes, output status, and terminal failure statuses', async () => {
    insertFile(sqlite, 'frame-1', 1);
    const { insertWithOrderKey } = jest.requireMock('../utils/orderKey') as {
      insertWithOrderKey: jest.Mock;
    };
    insertWithOrderKey.mockImplementationOnce(async (_tx, _table, values) => ({
      id: 'created-1',
      orderKey: 'a0',
      createdAt: 10,
      updatedAt: 10,
      ...values,
    }));
    sqlite
      .prepare(
        `INSERT INTO creation_board (id, title, created_at, updated_at) VALUES ('b1', 'Board', 10, 10)`,
      )
      .run();
    const created = await service.createTx(database, {
      annotations: { generalDraft: 'Edit', items: [{ id: 1, text: 'Hat', x: 0.5, y: 0.4 }] },
      boardId: 'b1',
      kind: 'video',
      mode: 'generate',
      modelId: 'model-v1',
      params: { duration: '5s' },
      prompt: 'Animate',
      providerId: 'provider',
      slots: { firstFrame: 'frame-1' },
    });
    expect(created).toMatchObject({
      annotations: { generalDraft: 'Edit', items: [{ id: 1, text: 'Hat', x: 0.5, y: 0.4 }] },
      files: { input: [], output: [], slots: { firstFrame: 'frame-1' } },
      kind: 'video',
      mode: 'generate',
      params: { duration: '5s' },
      status: null,
    });

    insertPainting(sqlite, 'painting-empty', 'a0', 10, { input: [], output: [] }, 'board-term');
    await service.markTerminalStatus('painting-empty', 'failed');
    await expect(service.getById('painting-empty')).resolves.toMatchObject({ status: 'failed' });

    await service.markTerminalStatus('painting-empty', 'canceled');
    await expect(service.getById('painting-empty')).resolves.toMatchObject({ status: 'canceled' });

    insertFile(sqlite, 'out-term', 11);
    await expect(
      service.replaceOutputs('painting-empty', ['out-term' as FileEntryId]),
    ).resolves.toMatchObject({
      status: 'succeeded',
    });
    await service.markTerminalStatus('painting-empty', 'failed');
    await expect(service.getById('painting-empty')).resolves.toMatchObject({ status: 'succeeded' });

    await expect(service.markTerminalStatus('missing-id', 'failed')).resolves.toBeUndefined();
  });

  it('fences stale terminal status and output writes after resetForRetryTx advances updatedAt', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      insertPainting(sqlite, 'painting-fenced', 'a0', 1000, { input: [], output: [] });
      insertFile(sqlite, 'stale-out-fenced', 1000);
      insertFile(sqlite, 'fresh-out-fenced', 1000);
      const staleUpdatedAt = new Date(1000).toISOString();

      const retried = await service.resetForRetryTx(database, 'painting-fenced', {
        inputFileIds: [],
        modelId: 'model-2',
        prompt: 'retry prompt',
        providerId: 'provider',
      });
      expect(Date.parse(retried.updatedAt)).toBe(1001);

      await service.markTerminalStatus('painting-fenced', 'canceled', staleUpdatedAt);
      await expect(service.getById('painting-fenced')).resolves.toMatchObject({ status: null });

      await expect(
        service.replaceOutputs(
          'painting-fenced',
          ['stale-out-fenced' as FileEntryId],
          undefined,
          staleUpdatedAt,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      const succeeded = await service.replaceOutputs(
        'painting-fenced',
        ['fresh-out-fenced' as FileEntryId],
        undefined,
        retried.updatedAt,
      );
      expect(succeeded).toMatchObject({
        files: { input: [], output: ['fresh-out-fenced'] },
        status: 'succeeded',
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('refuses to reuse a receipt that already holds outputs', async () => {
    insertPainting(sqlite, 'painting-done', 'a0', 1, { input: [], output: ['done-output'] });

    await expect(
      service.resetForRetryTx(database, 'painting-done', {
        inputFileIds: [],
        modelId: 'model-2',
        prompt: 'retry prompt',
        providerId: 'provider',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

function applyMigrations(database: DatabaseSync) {
  const directory = `${process.cwd()}/migrations/sqlite-drizzle`;
  const journal = JSON.parse(
    readFileSync(`${directory}/meta/_journal.json`, 'utf8'),
  ) as MigrationJournal;
  for (const { tag } of journal.entries) {
    const migration = readFileSync(`${directory}/${tag}.sql`, 'utf8');
    for (const statement of migration.split('--> statement-breakpoint')) {
      if (statement.trim()) {
        database.exec(statement);
      }
    }
  }
}

function insertPainting(
  database: DatabaseSync,
  id: string,
  orderKey: string,
  timestamp: number,
  files: PaintingFiles = { input: [], output: [] },
  boardId = `board-${id}`,
) {
  database
    .prepare(
      `INSERT OR IGNORE INTO creation_board (id, title, created_at, updated_at)
       VALUES (?, 'Board', ?, ?)`,
    )
    .run(boardId, timestamp, timestamp);
  database
    .prepare(
      `INSERT INTO painting_node
       (id, board_id, provider_id, model_id, prompt, order_key, created_at, updated_at, files)
       VALUES (?, ?, 'provider', 'provider::model', 'prompt', ?, ?, ?, ?)`,
    )
    .run(id, boardId, orderKey, timestamp, timestamp, JSON.stringify(files));
}

function touchBoard(database: DatabaseSync, id: string, updatedAt: number) {
  database.prepare('UPDATE creation_board SET updated_at = ? WHERE id = ?').run(updatedAt, id);
}

function boardIds(database: DatabaseSync) {
  return (
    database.prepare('SELECT id FROM creation_board ORDER BY id').all() as { id: string }[]
  ).map((row) => row.id);
}

/**
 * Reads the receipt straight from SQLite so the assertion sees the stored JSON
 * rather than whatever the service hands back.
 */
function readPaintingFiles(database: DatabaseSync, id: string): PaintingFiles | undefined {
  const row = database.prepare('SELECT files FROM painting_node WHERE id = ?').get(id) as
    | { files: string }
    | undefined;
  return row ? (JSON.parse(row.files) as PaintingFiles) : undefined;
}

/**
 * A painting's `files` column is not foreign-keyed, so entries only need to
 * exist where the service checks them at write time.
 */
function insertFile(database: DatabaseSync, fileId: string, timestamp: number) {
  database
    .prepare(
      `INSERT INTO file_entry
       (id, filename, media_type, size, created_at, updated_at, deleted_at)
       VALUES (?, ?, 'image/png', 4, ?, ?, NULL)`,
    )
    .run(fileId, `${fileId}.png`, timestamp, timestamp);
}
