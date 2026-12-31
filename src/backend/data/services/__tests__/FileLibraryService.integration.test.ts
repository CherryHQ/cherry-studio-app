import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import { validateFileLibraryReferences } from '@/backend/data/db/fileLibraryValidation';
import { createServiceTestDatabase } from '@/backend/data/serviceTestDatabase';

import { FileEntryService } from '../fileEntry';
import { FileLibraryService } from '../fileLibrary';

const id = (n: number) => `00000000-0000-7000-8000-${n.toString().padStart(12, '0')}`;

describe('file library folders, versions, and workspaces', () => {
  let database: ReturnType<typeof createServiceTestDatabase>;
  let library: FileLibraryService;
  let entries: FileEntryService;
  const create = (n: number, placement: Partial<Parameters<FileEntryService['create']>[0]> = {}) =>
    entries.create({
      id: id(n),
      filename: 'Notes.md',
      mediaType: 'text/markdown',
      size: 5,
      provenance: 'generated',
      ...placement,
    });

  beforeEach(() => {
    database = createServiceTestDatabase();
    library = new FileLibraryService(database.dbService);
    entries = new FileEntryService(database.dbService);
  });
  afterEach(() => database.sqlite.close());

  function validate() {
    validateFileLibraryReferences({
      folders: database.sqlite.prepare('SELECT * FROM file_folder').all() as never,
      files: database.sqlite.prepare('SELECT * FROM library_file').all() as never,
      versions: database.sqlite.prepare('SELECT * FROM file_entry').all() as never,
    });
    expect(database.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  }

  const write = (path: string, n: number) => ({
    path,
    entry: {
      id: id(n),
      filename: path.split('/').at(-1)!,
      size: 12,
      mediaType: 'application/octet-stream',
      provenance: 'generated' as const,
    },
  });

  it('mounts only the selected active tree and publishes nested paths and versions together', async () => {
    const root = await library.createFolder(null, 'Project');
    const src = await library.createFolder(root.id, 'src');
    const empty = await library.createFolder(src.id, 'empty');
    const hidden = await library.createFolder(root.id, 'trash');
    await create(1, { folderId: src.id });
    await create(2, { folderId: src.id, baseFileEntryId: id(1) });
    await create(3, { folderId: hidden.id });
    await library.trashFolder(hidden.id);
    await create(4);
    const tree = await library.workspaceTree(root.id);
    expect(tree.folders).toEqual(
      new Map([
        ['', root.id],
        ['src', src.id],
        ['src/empty', empty.id],
      ]),
    );
    expect([...tree.files.keys()]).toEqual(['src/Notes.md']);
    expect(tree.files.get('src/Notes.md')).toMatchObject({
      id: id(2),
      size: 5,
      mediaType: 'text/markdown',
      updatedAt: expect.any(Number),
    });
    const changed = jest.fn();
    const stop = subscribeDataApiChanges(changed);
    try {
      await library.publishWorkspace(
        tree,
        ['out/assets', 'out'],
        [write('out/assets/Icon.PNG', 5), write('src/Notes.md', 6)],
      );
      expect(changed).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
    const next = await library.workspaceTree(root.id);
    expect(next.files.get('out/assets/Icon.PNG')?.id).toBe(id(5));
    expect(next.files.get('src/Notes.md')?.id).toBe(id(6));
    expect((await library.list({ folderId: src.id })).items[0]?.versionCount).toBe(3);
    validate();
  });

  it('preserves history, Linux attributes and Trash across a coupled project commit', async () => {
    const root = await library.createFolder(null, 'Project');
    const src = await library.createFolder(root.id, 'src');
    const dist = await library.createFolder(root.id, 'dist');
    await create(1, { folderId: src.id });
    await create(2, { folderId: dist.id });
    const tree = await library.workspaceTree(root.id);
    await library.publishWorkspace(
      tree,
      [],
      [write('lib/build', 3), write('link', 4)],
      undefined,
      [
        { op: 'move', from: 'src', path: 'lib' },
        { op: 'move', from: 'src/Notes.md', path: 'lib/build' },
        { op: 'trash', path: 'dist' },
        { op: 'trash', path: 'dist/Notes.md' },
        { op: 'attributes', path: 'lib/build', mode: 0o755 },
        { op: 'attributes', path: 'link', mode: 0o777, target: 'lib/build' },
      ],
      id(97),
    );
    expect(await library.hasWorkspacePublication(id(97))).toBe(true);
    const next = await library.workspaceTree(root.id);
    expect(next.folders.get('lib')).toBe(src.id);
    expect(next.folders.has('dist')).toBe(false);
    expect(next.files.get('lib/build')?.libraryFileId).toBe(
      tree.files.get('src/Notes.md')?.libraryFileId,
    );
    expect(next.attributes.get('lib/build')).toEqual({ mode: 0o755 });
    expect(next.attributes.get('link')).toEqual({ mode: 0o777, target: 'lib/build' });
    expect((await library.list({ folderId: src.id })).items[0]?.versionCount).toBe(2);
    await library.restore('folder', dist.id);
    expect((await library.workspaceTree(root.id)).files.get('dist/Notes.md')?.id).toBe(id(2));
    validate();
  });

  it('does not move or trash concurrent files or record a commit on conflict', async () => {
    const root = await library.createFolder(null, 'Project');
    const src = await library.createFolder(root.id, 'src');
    const tree = await library.workspaceTree(root.id);
    await create(1, { folderId: src.id });
    await expect(
      library.publishWorkspace(tree, [], [], undefined, [{ op: 'trash', path: 'src' }], id(98)),
    ).rejects.toMatchObject({ status: 409 });
    expect(await library.hasWorkspacePublication(id(98))).toBe(false);
    const next = await library.workspaceTree(root.id);
    expect(next.files.get('src/Notes.md')?.id).toBe(id(1));
    await expect(
      library.publishWorkspace(
        next,
        ['OUT'],
        [],
        undefined,
        [{ op: 'move', from: 'src/Notes.md', path: 'out' }],
        id(99),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await library.hasWorkspacePublication(id(99))).toBe(false);
    validate();
  });

  it('rolls back all writes and directories if an editor wins the version race', async () => {
    const root = await library.createFolder(null, 'Project');
    await create(1, { folderId: root.id });
    const tree = await library.workspaceTree(root.id);
    await create(2, { folderId: root.id, baseFileEntryId: id(1) });
    await expect(
      library.publishWorkspace(tree, ['out'], [write('out/x', 3), write('Notes.md', 4)]),
    ).rejects.toMatchObject({ status: 409 });
    const next = await library.workspaceTree(root.id);
    expect(next.folders.has('out')).toBe(false);
    expect(next.files.get('Notes.md')?.id).toBe(id(2));
    expect(await entries.findById(id(3))).toBeNull();
    validate();
  });

  it('rejects noncanonical paths and a folder replaced at the same path', async () => {
    const root = await library.createFolder(null, 'Project');
    const original = await library.createFolder(root.id, 'src');
    const tree = await library.workspaceTree(root.id);
    await library.trashFolder(original.id);
    await library.createFolder(root.id, 'src');
    for (const path of ['../x', 'src/../x', '/x', 'src/x', './x', 'src//x'])
      await expect(library.publishWorkspace(tree, [], [write(path, 3)])).rejects.toThrow();
    expect((await library.workspaceTree(root.id)).files.size).toBe(0);
    validate();
  });

  it.each([1, 50])('publishes one committed batch for %i versions in a folder', async (count) => {
    const folder = await library.createFolder(null, 'Folder');
    for (let index = 1; index <= count; index += 1)
      await create(index, { folderId: folder.id, filename: `File-${index}.txt` });
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      await library.trashFolder(folder.id);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(
        changed.mock.calls[0]![0].filter((path: string) => path.startsWith('/files/entries/')),
      ).toHaveLength(count);
      expect(changed.mock.calls[0]![0]).not.toContain('/agent-sessions');
      changed.mockClear();
      await library.restore('folder', folder.id);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(
        changed.mock.calls[0]![0].filter((path: string) => path.startsWith('/files/entries/')),
      ).toHaveLength(count);
      changed.mockClear();
      await library.updateFile(id(1), { name: 'Renamed.txt' });
      expect(changed).toHaveBeenCalledWith(['/files/library']);
    } finally {
      unsubscribe();
    }
  });

  it('keeps duplicate root files and resolves normalized collisions when moving into folders', async () => {
    const folder = await library.createFolder(null, 'Research');
    await create(1, { filename: 'Café.md' });
    await create(2, { filename: 'CAFE\u0301.md' });
    await library.updateFile(id(1), { folderId: folder.id });
    await library.updateFile(id(2), { folderId: folder.id });
    expect(
      (await library.list({ folderId: folder.id })).items.map((file) => file.name).sort(),
    ).toEqual(['CAFÉ (2).md', 'Café.md']);
    await expect(library.createFolder(folder.id, 'café.md')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    validate();
  });

  it('organizes files from different folders without changing their versions or entry references', async () => {
    const source = await library.createFolder(null, 'Source');
    const target = await library.createFolder(null, 'Archive');
    await create(1, { folderId: source.id });
    await create(2, { baseFileEntryId: id(1) });
    await create(3);
    await create(4, { filename: 'Painting.png', mediaType: 'image/png' });
    await create(5, { folderId: target.id });
    const before = await Promise.all([1, 2, 3, 4].map((n) => entries.getById(id(n))));
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      expect(await library.moveFiles([id(2), id(3), id(4), id(2)], target.id)).toEqual([
        { fileEntryId: id(2), status: 'moved' },
        { fileEntryId: id(3), status: 'moved' },
        { fileEntryId: id(4), status: 'moved' },
      ]);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(changed).toHaveBeenCalledWith(['/files/library']);
    } finally {
      unsubscribe();
    }
    expect(
      (await library.list({ folderId: target.id })).items.map((file) => file.name).sort(),
    ).toEqual(['Notes (2).md', 'Notes (3).md', 'Notes.md', 'Painting.png']);
    expect((await library.list({ folderId: source.id })).items).toEqual([]);
    expect((await library.history(id(1))).map((entry) => entry.id)).toEqual([id(2), id(1)]);
    expect(await Promise.all([1, 2, 3, 4].map((n) => entries.getById(id(n))))).toEqual(before);
    validate();
  });

  it('preserves duplicate root names and treats files already at the destination as unchanged', async () => {
    const first = await library.createFolder(null, 'First');
    const second = await library.createFolder(null, 'Second');
    await create(1, { folderId: first.id });
    await create(2, { folderId: second.id });
    await create(3);
    const existing = await library.file(id(3));
    expect(await library.moveFiles([id(1), id(2), id(3)], null)).toEqual([
      { fileEntryId: id(1), status: 'moved' },
      { fileEntryId: id(2), status: 'moved' },
      { fileEntryId: id(3), status: 'unchanged' },
    ]);
    expect((await library.list({ folderId: null })).items.map((file) => file.name)).toEqual([
      'Notes.md',
      'Notes.md',
      'Notes.md',
    ]);
    expect(await library.file(id(3))).toEqual(existing);
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      expect(await library.moveFiles([id(1), id(2), id(3)], null)).toEqual(
        [1, 2, 3].map((n) => ({ fileEntryId: id(n), status: 'unchanged' })),
      );
      expect(changed).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
    validate();
  });

  it('keeps successful moves committed when another file fails and retries without moving it twice', async () => {
    const target = await library.createFolder(null, 'Archive');
    await create(1);
    await create(2);
    await create(3);
    database.sqlite.exec(`CREATE TRIGGER reject_file_move BEFORE UPDATE OF folder_id ON library_file
      WHEN OLD.id = '${id(2)}' BEGIN SELECT RAISE(ABORT, 'Rejected move'); END;`);
    expect(await library.moveFiles([id(1), id(2), id(3)], target.id)).toEqual([
      { fileEntryId: id(1), status: 'moved' },
      { fileEntryId: id(2), status: 'failed', code: 'INTERNAL_SERVER_ERROR' },
      { fileEntryId: id(3), status: 'moved' },
    ]);
    expect((await library.list({ folderId: null })).items.map((file) => file.id)).toEqual([id(2)]);
    database.sqlite.exec('DROP TRIGGER reject_file_move');
    expect(await library.moveFiles([id(1), id(2), id(3)], target.id)).toEqual([
      { fileEntryId: id(1), status: 'unchanged' },
      { fileEntryId: id(2), status: 'moved' },
      { fileEntryId: id(3), status: 'unchanged' },
    ]);
    validate();
  });

  it('reports unavailable sources and destinations without restoring files or falling back to root', async () => {
    const source = await library.createFolder(null, 'Source');
    const target = await library.createFolder(null, 'Archive');
    await create(1, { folderId: source.id });
    await create(2, { folderId: source.id });
    await library.trashFileEntry(id(2));
    expect(await library.moveFiles([id(1), id(2), id(99)], target.id)).toEqual([
      { fileEntryId: id(1), status: 'moved' },
      { fileEntryId: id(2), status: 'failed', code: 'NOT_FOUND' },
      { fileEntryId: id(99), status: 'failed', code: 'NOT_FOUND' },
    ]);
    await library.trashFolder(source.id);
    expect(await library.moveFiles([id(1)], source.id)).toEqual([
      { fileEntryId: id(1), status: 'failed', code: 'NOT_FOUND' },
    ]);
    expect((await library.file(id(1))).folderId).toBe(target.id);
    expect((await library.list({ folderId: null })).items).toEqual([]);
    validate();
  });

  it('keeps a stable path and rejects a second writer based on an old version', async () => {
    const folder = await library.createFolder(null, 'Research');
    const original = await create(1, { folderId: folder.id });
    const next = await create(2, {
      baseFileEntryId: original.id,
      baseUpdatedAt: original.updatedAt,
      workspaceFolderId: folder.id,
    });
    await expect(
      create(3, { baseFileEntryId: original.id, baseUpdatedAt: original.updatedAt }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await library.resolvePath(folder.id, './Notes.md')).file?.currentEntryId).toBe(next.id);
    expect((await library.history(id(1))).map((entry) => entry.id)).toEqual([id(2), id(1)]);
    expect((await library.list({ folderId: folder.id })).items).toMatchObject([
      { name: 'Notes.md', versionCount: 2 },
    ]);
    expect((await entries.getById(original.id)).filename).toBe('Notes.md');
    await expect(entries.findById(id(3))).resolves.toBeNull();
    validate();
  });

  it('returns the assigned workspace copy name and keeps the original version name', async () => {
    const folder = await library.createFolder(null, 'Workspace');
    const original = await create(1, { folderId: folder.id });
    const copy = await create(2, { folderId: folder.id, workspaceFolderId: folder.id });
    expect(copy.filename).toBe('Notes (2).md');
    expect((await library.resolvePath(folder.id, copy.filename)).file?.currentEntryId).toBe(
      copy.id,
    );
    expect((await entries.getById(original.id)).filename).toBe('Notes.md');
    const imported = await create(3, { folderId: folder.id, provenance: 'imported' });
    expect(imported.filename).toBe('Notes.md');
    validate();
  });

  it('rejects draft and version writes when the expected folder or filename is stale', async () => {
    const folder = await library.createFolder(null, 'Workspace');
    const draft = await create(1, { folderId: folder.id });
    for (const placement of [{ expectedName: 'Renamed.md' }, { folderId: null }]) {
      await expect(
        entries.withWriteTx((tx) =>
          entries.assertCurrentTx(tx, draft.id, { ...placement, baseUpdatedAt: draft.updatedAt }),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        create(2, { ...placement, baseFileEntryId: draft.id, baseUpdatedAt: draft.updatedAt }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    }
    expect((await library.history(draft.id)).map((entry) => entry.id)).toEqual([draft.id]);
    validate();
  });

  it('checks mutable draft revisions and destination ancestry in the commit transaction', async () => {
    const root = await library.createFolder(null, 'Workspace');
    const child = await library.createFolder(root.id, 'Reports');
    const source = await create(1, { folderId: child.id });
    const changed = await entries.withWriteTx((tx) => entries.updateSizeTx(tx, source.id, 9));
    expect(changed.updatedAt).toBeGreaterThan(source.updatedAt);
    await expect(
      entries.withWriteTx((tx) =>
        entries.assertCurrentTx(tx, source.id, { baseUpdatedAt: source.updatedAt }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await library.updateFolder(child.id, { parentId: null });
    await expect(
      create(2, { baseFileEntryId: source.id, workspaceFolderId: root.id }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(library.createFolder(child.id, 'Late', root.id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    validate();
  });

  it('refuses cycles and conflicting path creation without leaving orphan entries', async () => {
    const root = await library.createFolder(null, 'Workspace');
    const child = await library.createFolder(root.id, 'Child');
    await expect(library.updateFolder(root.id, { parentId: child.id })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await create(1, { folderId: root.id, conflictIfExists: true });
    await expect(create(2, { folderId: root.id, conflictIfExists: true })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect((await library.list({ folderId: root.id })).items).toHaveLength(1);
    validate();
  });

  it('paginates literal workspace matches via async SQLite across more than 999 folders', async () => {
    const root = await library.createFolder(null, 'Workspace');
    const child = await library.createFolder(root.id, 'Child');
    const nested = await library.createFolder(child.id, 'Nested');
    const deleted = await library.createFolder(root.id, 'Deleted');
    const hidden = await library.createFolder(deleted.id, 'Hidden');
    await create(1, { folderId: nested.id, filename: 'Report%_one.md' });
    await create(2, { folderId: child.id, filename: 'Report%_two.md' });
    await create(3, { folderId: nested.id, filename: 'ReportXX.md' });
    await create(4, { folderId: hidden.id, filename: 'Report%_hidden.md' });
    await create(5, { filename: 'Report%_outside.md' });
    database.sqlite.prepare('UPDATE file_folder SET deleted_at = 1 WHERE id = ?').run(deleted.id);
    database.sqlite.exec('UPDATE library_file SET updated_at = 100');
    database.sqlite
      .prepare(`WITH RECURSIVE numbers(n) AS (
        VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 1000
      ) INSERT INTO file_folder (id, parent_id, name, name_key, created_at, updated_at)
      SELECT 'bulk-' || n, ?, 'Folder-' || n, 'folder-' || n, 1, 1 FROM numbers`)
      .run(root.id);

    const sqliteReader = database.dbService.getSqlite();
    const getAllAsync = jest.spyOn(sqliteReader, 'getAllAsync');
    jest.spyOn(database.dbService, 'getSqlite').mockReturnValue(sqliteReader);
    const query = { folderId: root.id, workspaceId: root.id, search: '%_', limit: 1 };
    const first = await library.list(query);
    expect(first.items.map((item) => item.id)).toEqual([id(2)]);
    expect(first.nextCursor).toBeDefined();
    const second = await library.list({ ...query, cursor: first.nextCursor });
    expect(second.items).toMatchObject([{ id: id(1), entry: { id: id(1) }, versionCount: 1 }]);
    expect(second.nextCursor).toBeUndefined();
    expect(getAllAsync).toHaveBeenCalledTimes(2);
    expect(getAllAsync).toHaveBeenCalledWith(expect.stringContaining('WITH RECURSIVE'), [
      root.id,
      '%\\%\\_%',
      2,
    ]);
    await expect(library.contains(root.id, id(1))).resolves.toBe(true);
    await expect(library.contains(root.id, id(4))).resolves.toBe(false);
  });

  it('terminates descendant traversal for stored cycles and checks deleted descendants on moves', async () => {
    const root = await library.createFolder(null, 'Workspace');
    const child = await library.createFolder(root.id, 'Child');
    database.sqlite
      .prepare('UPDATE file_folder SET parent_id = ? WHERE id = ?')
      .run(child.id, root.id);
    database.sqlite.prepare('UPDATE file_folder SET deleted_at = 1 WHERE id = ?').run(child.id);
    await expect(library.updateFolder(root.id, { parentId: child.id })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'A folder cannot be moved into itself or a descendant.',
    });
  });

  it('restores the entire subtree and its history, keeping Session bindings and Agent defaults until purge', async () => {
    const root = await library.createFolder(null, 'Workspace');
    const child = await library.createFolder(root.id, 'Reports');
    await create(1, { folderId: child.id });
    await create(2, { baseFileEntryId: id(1) });
    database.sqlite
      .exec(`INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Chat', 'a0', 1, 1);
      INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at) VALUES ('session', 'agent', 1, 1, 1);`);
    const agentDefault = database.sqlite.prepare(
      'SELECT default_workspace_folder_id FROM agent WHERE id = ?',
    );
    database.sqlite
      .prepare('UPDATE agent SET default_workspace_folder_id = ? WHERE id = ?')
      .run(child.id, 'agent');
    await library.bindWorkspace('session', root.id);
    await expect(library.bindWorkspace('session', child.id, null)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect((await library.workspaceBinding('session'))?.id).toBe(root.id);
    await expect(library.bindWorkspace('session', child.id, root.id)).resolves.toMatchObject({
      id: child.id,
    });
    await expect(library.bindWorkspace('session', null, root.id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await library.bindWorkspace('session', root.id, child.id);
    expect(await library.trashFolder(root.id)).toEqual(expect.arrayContaining([id(1), id(2)]));
    expect((await library.workspaceBinding('session'))?.id).toBe(root.id);
    await expect(library.workspace('session')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(agentDefault.get('agent')).toEqual({ default_workspace_folder_id: child.id });
    await expect(entries.findAvailableByIds([id(1), id(2)])).resolves.toEqual([]);
    validate();
    await library.restore('folder', root.id);
    expect((await library.workspace('session'))?.id).toBe(root.id);
    expect((await library.history(id(1))).map((entry) => entry.id)).toEqual([id(2), id(1)]);
    await library.trashFolder(root.id);
    const deletedAt = (await library.folder(root.id))!.deletedAt!;
    const changed = jest.fn(() => {
      expect(agentDefault.get('agent')).toEqual({ default_workspace_folder_id: null });
    });
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      const purged = await library.purge({
        kind: 'folder',
        thumbnailEntryId: null,
        id: root.id,
        title: root.name,
        deletedAt,
        size: 10,
      });
      expect(purged?.map((entry) => entry.id)).toEqual(expect.arrayContaining([id(1), id(2)]));
      expect(changed).toHaveBeenCalledTimes(1);
      expect(changed).toHaveBeenCalledWith(
        expect.arrayContaining([
          '/files/folders',
          '/agent-sessions',
          '/agent-sessions/session',
          '/agents',
          '/agents/agent',
        ]),
      );
    } finally {
      unsubscribe();
    }
    await expect(library.workspaceBinding('session')).resolves.toBeNull();
    validate();
  });

  it('restores into the root when the original parent is unavailable and disambiguates names', async () => {
    const parent = await library.createFolder(null, 'Parent');
    const child = await library.createFolder(parent.id, 'Reports');
    await library.trashFolder(child.id);
    await library.trashFolder(parent.id);
    await library.createFolder(null, 'Reports');
    await library.restore('folder', child.id);
    expect(await library.folder(child.id)).toMatchObject({
      parentId: null,
      name: 'Reports (2)',
      deletedAt: null,
    });
    validate();
  });

  it('rolls back a cancelled folder deletion before committing any of its subtree', async () => {
    const folder = await library.createFolder(null, 'Reports');
    await create(1, { folderId: folder.id });
    await create(2, { baseFileEntryId: id(1) });
    const controller = new AbortController();
    database.sqlite.function('cancel_tool', () => {
      controller.abort();
      return null;
    });
    database.sqlite.exec(`CREATE TRIGGER cancel_folder_mutation BEFORE UPDATE ON file_folder
      BEGIN SELECT cancel_tool(); END;`);

    await expect(library.trashFolder(folder.id, controller.signal)).rejects.toThrow();
    expect(await library.folder(folder.id)).toMatchObject({ deletedAt: null });
    expect((await library.history(id(1))).map((entry) => entry.id)).toEqual([id(2), id(1)]);
    validate();
  });

  it('keeps conversation-only entries out of library views and promotes them cleanly', async () => {
    const folder = await library.createFolder(null, 'Research');
    await create(1, { folderId: folder.id, filename: 'chart.png', mediaType: 'image/png' });
    const convOnly = await entries.create({
      id: id(2),
      filename: 'chart.png',
      mediaType: 'image/png',
      size: 128,
      provenance: 'imported',
      saveToLibrary: false,
    });
    const convRoot = await entries.create({
      id: id(3),
      filename: 'summary.pdf',
      mediaType: 'application/pdf',
      size: 256,
      provenance: 'imported',
      saveToLibrary: false,
    });

    expect(convOnly.isConversationOnly).toBe(true);
    expect((await library.list()).items.map((item) => item.entry.id)).toEqual([id(1)]);
    expect(await library.fileForEntry(id(2))).toBeNull();
    expect(await library.contains(folder.id, id(2))).toBe(false);
    validate();

    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    let promotedFolderFile;
    let promotedRootFile;
    try {
      promotedFolderFile = await library.saveEntryToLibrary(id(2), folder.id);
      promotedRootFile = await library.saveEntryToLibrary(id(3));
    } finally {
      unsubscribe();
    }

    expect(promotedFolderFile).toMatchObject({
      id: id(2),
      folderId: folder.id,
      name: 'chart (2).png',
      versionCount: 1,
      entry: {
        id: id(2),
        filename: 'chart.png',
        updatedAt: convOnly.updatedAt,
      },
    });
    expect(promotedFolderFile.entry.isConversationOnly).toBeUndefined();
    expect(promotedRootFile).toMatchObject({
      id: id(3),
      folderId: null,
      name: 'summary.pdf',
      versionCount: 1,
      entry: {
        id: id(3),
        updatedAt: convRoot.updatedAt,
      },
    });
    expect(promotedRootFile.entry.isConversationOnly).toBeUndefined();
    expect(changed).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenNthCalledWith(
      1,
      expect.arrayContaining(['/files/library', `/files/entries/${id(2)}`]),
    );
    expect(await library.contains(folder.id, id(2))).toBe(true);
    expect((await library.list()).items.map((item) => item.entry.id)).toEqual(
      expect.arrayContaining([id(1), id(2), id(3)]),
    );

    // Repeating promotion is idempotent when folderId is omitted or matches, and rejects conflicts.
    const otherFolder = await library.createFolder(null, 'Archive');
    const repeatChanged = jest.fn();
    const unsubRepeat = subscribeDataApiChanges(repeatChanged);
    try {
      await expect(library.saveEntryToLibrary(id(2))).resolves.toEqual(promotedFolderFile);
      await expect(library.saveEntryToLibrary(id(2), folder.id)).resolves.toEqual(
        promotedFolderFile,
      );
      await expect(library.saveEntryToLibrary(id(2), null)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      await expect(library.saveEntryToLibrary(id(2), otherFolder.id)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(await library.contains(folder.id, id(2))).toBe(true);
      expect(repeatChanged).not.toHaveBeenCalled();
    } finally {
      unsubRepeat();
    }
    validate();
  });

  it('rejects saveEntryToLibrary when the entry or target folder does not exist', async () => {
    const folder = await library.createFolder(null, 'Inbox');
    const convOnly = await entries.create({
      id: id(1),
      filename: 'chart.png',
      mediaType: 'image/png',
      size: 64,
      provenance: 'imported',
      saveToLibrary: false,
    });
    const inLibrary = await entries.create({
      id: id(2),
      filename: 'saved.png',
      mediaType: 'image/png',
      size: 64,
      provenance: 'imported',
      folderId: folder.id,
    });

    await expect(library.saveEntryToLibrary(id(99))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(library.saveEntryToLibrary(convOnly.id, id(99))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await library.fileForEntry(convOnly.id)).toBeNull();

    await expect(library.saveEntryToLibrary(inLibrary.id, id(99))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await library.contains(folder.id, inLibrary.id)).toBe(true);
    validate();
  });
});
