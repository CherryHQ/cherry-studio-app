import { MAX_FILE_MOVE_BATCH_SIZE } from '@/shared/data/types/fileLibrary';

import { createFileHandlers } from '../files';

const entryId = '00000000-0000-7000-8000-000000000001';

describe('file Data API handlers', () => {
  it('validates bounded move requests before any mutation, including an explicit root destination', async () => {
    const results = [{ fileEntryId: entryId, status: 'moved' }];
    const library = { moveFiles: jest.fn(async () => results) };
    const handlers = createFileHandlers({} as never, {} as never, library as never);
    const move = handlers['/files/library/move'].POST;
    for (const body of [
      { fileEntryIds: [], folderId: null },
      {
        fileEntryIds: Array.from({ length: MAX_FILE_MOVE_BATCH_SIZE + 1 }, () => entryId),
        folderId: null,
      },
      { fileEntryIds: ['invalid'], folderId: null },
      { fileEntryIds: [entryId], folderId: 'invalid' },
      { fileEntryIds: [entryId] },
    ])
      expect(() => move({ body } as never)).toThrow();
    expect(library.moveFiles).not.toHaveBeenCalled();
    await expect(move({ body: { fileEntryIds: [entryId], folderId: null } })).resolves.toEqual(
      results,
    );
    expect(library.moveFiles).toHaveBeenCalledWith([entryId], null);
  });

  it('reads a folder by UUID, including trashed and deleted folders', async () => {
    const folder = { id: entryId, deletedAt: 2 };
    const library = { folder: jest.fn().mockResolvedValueOnce(folder).mockResolvedValueOnce(null) };
    const handlers = createFileHandlers({} as never, {} as never, library as never);
    const read = handlers['/files/folders/:id'].GET;

    await expect(read({ params: { id: entryId } })).resolves.toEqual(folder);
    await expect(read({ params: { id: entryId } })).resolves.toBeNull();
    expect(() => read({ params: { id: 'bad-id' } })).toThrow();
    expect(library.folder).toHaveBeenNthCalledWith(1, entryId);
    expect(library.folder).toHaveBeenCalledTimes(2);
  });

  it('validates the id before delegating the entry lookup', async () => {
    const entries = { getById: jest.fn(async () => ({ id: entryId })) };
    const handlers = createFileHandlers(entries as never, {} as never);

    await expect(handlers['/files/entries/:id'].GET({ params: { id: entryId } })).resolves.toEqual({
      id: entryId,
    });
    expect(entries.getById).toHaveBeenCalledWith(entryId);

    expect(() => handlers['/files/entries/:id'].GET({ params: { id: 'not-a-uuid' } })).toThrow();
    expect(entries.getById).toHaveBeenCalledTimes(1);
  });

  it('validates save-to-library inputs and delegates promotion to FileLibraryService', async () => {
    const folderId = '00000000-0000-7000-8000-000000000002';
    const promoted = { id: entryId, folderId, name: 'photo.png' };
    const library = { saveEntryToLibrary: jest.fn(async () => promoted) };
    const handlers = createFileHandlers({} as never, {} as never, library as never);
    const save = handlers['/files/entries/:id/save-to-library'].POST;
    const signal = new AbortController().signal;

    await expect(save({ params: { id: entryId }, body: { folderId }, signal })).resolves.toEqual(
      promoted,
    );
    expect(library.saveEntryToLibrary).toHaveBeenCalledWith(entryId, folderId, signal);

    await expect(
      save({ params: { id: entryId }, body: { folderId: null }, signal }),
    ).resolves.toEqual(promoted);
    expect(library.saveEntryToLibrary).toHaveBeenLastCalledWith(entryId, null, signal);

    await expect(save({ params: { id: entryId }, body: {}, signal })).resolves.toEqual(promoted);
    expect(library.saveEntryToLibrary).toHaveBeenLastCalledWith(entryId, undefined, signal);

    await expect(save({ params: { id: entryId }, signal } as never)).resolves.toEqual(promoted);
    expect(library.saveEntryToLibrary).toHaveBeenLastCalledWith(entryId, undefined, signal);

    expect(() => save({ params: { id: 'bad-id' }, body: {} } as never)).toThrow();
    expect(() =>
      save({ params: { id: entryId }, body: { folderId: 'bad-folder' } } as never),
    ).toThrow();
    expect(() => save({ params: { id: entryId }, body: { extra: true } } as never)).toThrow();
    expect(library.saveEntryToLibrary).toHaveBeenCalledTimes(4);
  });
});
