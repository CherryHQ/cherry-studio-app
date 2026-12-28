import { fileLibraryService } from '@/backend/data/services/fileLibrary';
import { lineChanges, rowChanges } from '@/backend/services/file/compare';
import { FileEntrySchema } from '@/shared/data/types/file';

import { managedFiles } from '../file/managedFiles';
import { createVersionTools } from '../file/versions';

jest.mock('@/backend/data/services/fileLibrary', () => ({
  fileLibraryService: { fileForEntry: jest.fn(), history: jest.fn() },
}));
jest.mock('@/backend/services/file/storage', () => ({
  getInternalFileUri: () => 'file:///old',
}));
jest.mock('../file/managedFiles', () => ({
  managedFiles: {
    resolveAvailable: jest.fn(),
    size: () => 2,
    localUri: () => 'file:///current',
    createFileEntry: jest.fn(),
  },
}));

const current = '00000000-0000-7000-8000-000000000001';
const old = '00000000-0000-7000-8000-000000000002';
const entry = FileEntrySchema.parse({
  id: old,
  filename: 'notes.txt',
  mediaType: 'text/plain',
  size: 2,
  createdAt: 1,
  updatedAt: 1,
  provenance: 'imported',
});
const access = { resolveRead: jest.fn(async () => current), folderId: null };
const tool = createVersionTools(access).find((t) => t.providerName === 'restore_version')!;
const execute = (version_id: string, revision = 2) =>
  tool.execute({
    input: { file_entry_id: current, version_id, revision },
    signal: new AbortController().signal,
    toolCallId: 'call',
    turnId: 'turn',
  });

test('restore refuses stale and unrelated versions before copying and commits with both guards', async () => {
  (fileLibraryService.fileForEntry as jest.Mock).mockResolvedValue({
    id: current,
    currentEntryId: current,
    name: 'renamed.txt',
    folderId: null,
  });
  jest
    .mocked(fileLibraryService.history)
    .mockResolvedValue([FileEntrySchema.parse({ ...entry, id: current, updatedAt: 2 }), entry]);
  jest.mocked(managedFiles.resolveAvailable).mockResolvedValue(
    new Map([
      [
        current,
        {
          fileEntryId: current,
          name: 'notes.txt',
          size: 2,
          revision: 2,
          mediaType: 'text/plain',
        },
      ],
    ]),
  );
  jest.mocked(managedFiles.createFileEntry).mockResolvedValue(entry);
  expect(tool.approval).toBe('ask');
  await execute(old, 1);
  await execute('00000000-0000-7000-8000-000000000003');
  expect(managedFiles.createFileEntry).not.toHaveBeenCalled();
  await execute(old);
  expect(managedFiles.createFileEntry).toHaveBeenCalledWith(
    expect.objectContaining({
      uri: 'file:///old',
      name: 'renamed.txt',
      baseFileEntryId: current,
      baseUpdatedAt: 2,
      workspaceFolderId: null,
    }),
    expect.anything(),
  );
});

test('aligns unchanged lines, preserves insertion positions and paginates changes', () => {
  expect(lineChanges('a\nb\nc', 'a\nx\nb\nd', 0, 1)).toMatchObject({
    total: 2,
    changes: [{ leftLine: 2, removed: 0, after: 'x' }],
    nextOffset: 1,
  });
  expect(lineChanges('a\nb\nc', 'a\nx\nb\nd', 1, 1)).toMatchObject({
    changes: [{ before: 'c', after: 'd' }],
    nextOffset: null,
  });
  expect(lineChanges('a\r\na', 'a\na', 0, 10).total).toBe(0);
});

test('matches rows by unique key regardless of row or column order', () => {
  const rows = [
    { id: 'a', v: 1 },
    { id: 'b', v: 2 },
    { id: 'c', v: 3 },
  ];
  expect(
    rowChanges(
      rows,
      [
        { id: 'b', v: 3 },
        { v: 1, id: 'a' },
        { id: 'd', v: 4 },
      ],
      'id',
      0,
      10,
    ).counts,
  ).toEqual({ added: 1, removed: 1, changed: 1 });
  expect(() => rowChanges([...rows, ...rows], [], 'id', 0, 1)).toThrow('unique');
});
