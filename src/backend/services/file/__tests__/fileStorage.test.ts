import { File } from 'expo-file-system';
import * as disk from 'expo-file-system/legacy';
import { v7 } from 'uuid';

import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import { fileEntryService, type FileEntryService } from '@/backend/data/services/fileEntry';
import { fileLibraryService, FileLibraryService } from '@/backend/data/services/fileLibrary';
import { createServiceTestDatabase } from '@/backend/data/serviceTestDatabase';
import { type FileEntry, FileEntrySchema } from '@/shared/data/types/file';
import { readAiContentText } from '@/shared/utils/aiContentText';

import { imageThumbnailCacheKey } from '../preview/filePreviewCache';
import {
  createInternalEntry,
  deleteInternalEntry,
  deleteInternalFile,
  discardInternalEntries,
  getFileUri,
  getInternalFileUri,
  imageUriToDataUrl,
  managedFileForEntry,
  readFileUriBytes,
  resolveFileEntry,
  rewriteInternalTextEntry,
} from '../storage';
import {
  openWorkspaceFiles,
  openWorkspaceAttachments,
  recoverWorkspacePublication,
  publishWorkspaceCompaction,
} from '../workspace';

jest.mock('expo-file-system/legacy', () => ({
  getInfoAsync: jest.fn(),
  writeAsStringAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  moveAsync: jest.fn(),
  deleteAsync: jest.fn(),
}));

jest.mock('uuid', () => ({
  v4: jest.fn(() => '00000000-0000-4000-8000-000000000001'),
  v7: jest.fn(() => '00000000-0000-7000-8000-000000000001'),
}));

jest.mock('expo-file-system', () => {
  const directories = new Set<string>();
  const files = new Map<string, number>();
  const contents = new Map<string, string | Uint8Array>();
  const copies: { destination: string; source: string }[] = [];
  const failures = new Set<string>();
  const writeFailures = new Set<string>();
  const writes: { content: string | Uint8Array; options?: unknown; uri: string }[] = [];
  const paths = { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///documents/' } };
  const joinUri = (parts: (string | { uri: string })[], isDirectory: boolean) => {
    const [first, ...rest] = parts.map((part) => (typeof part === 'string' ? part : part.uri));
    let uri = first?.replace(/\/+$/, '') ?? '';

    for (const part of rest) {
      uri += `/${part.replace(/^\/+|\/+$/g, '')}`;
    }

    return isDirectory ? `${uri}/` : uri;
  };

  class MockDirectory {
    readonly uri: string;

    constructor(...parts: (string | { uri: string })[]) {
      this.uri = joinUri(parts, true);
    }

    get exists() {
      return directories.has(this.uri);
    }

    create() {
      directories.add(this.uri);
    }
  }

  class MockFile {
    uri: string;

    constructor(...parts: (string | { uri: string })[]) {
      this.uri = joinUri(parts, false);
    }

    get exists() {
      return files.has(this.uri);
    }

    get name() {
      return this.uri.split('/').pop() ?? '';
    }

    get size() {
      return files.get(this.uri) ?? 0;
    }

    get type() {
      return this.uri.endsWith('.jpg') ? 'image/jpeg' : '';
    }

    async base64() {
      return 'encoded';
    }

    async text() {
      return String(contents.get(this.uri) ?? '');
    }

    async bytes() {
      return Uint8Array.from([116, 101, 120, 116]);
    }

    async move(destination: MockFile, options?: { overwrite?: boolean }) {
      if (destination.exists && !options?.overwrite) {
        throw new Error(`Destination already exists: ${destination.uri}`);
      }
      files.set(destination.uri, this.size);
      const content = contents.get(this.uri);
      if (content !== undefined) contents.set(destination.uri, content);
      this.delete();
      this.uri = destination.uri;
    }

    async copy(destination: MockFile) {
      copies.push({ destination: destination.uri, source: this.uri });
      files.set(destination.uri, files.get(this.uri) ?? 0);
      const content = contents.get(this.uri);
      if (content === undefined) contents.delete(destination.uri);
      else contents.set(destination.uri, content);
      if (failures.has(this.uri)) {
        throw new Error(`copy failed: ${this.uri}`);
      }
    }

    delete() {
      files.delete(this.uri);
      contents.delete(this.uri);
    }

    writeSync() {
      throw new Error('Unexpected synchronous file write');
    }

    async write(content: string | Uint8Array, options?: unknown) {
      writes.push({ content, options, uri: this.uri });
      files.set(this.uri, content.length);
      contents.set(this.uri, content);
      if (writeFailures.has(this.uri)) {
        throw new Error(`write failed: ${this.uri}`);
      }
    }
  }

  return {
    Directory: MockDirectory,
    File: MockFile,
    Paths: paths,
    testState: {
      contents,
      copies,
      directories,
      failures,
      files,
      paths,
      writeFailures,
      writes,
    },
  };
});

type FileSystemTestState = {
  contents: Map<string, string | Uint8Array>;
  copies: { destination: string; source: string }[];
  directories: Set<string>;
  failures: Set<string>;
  files: Map<string, number>;
  paths: { cache: { uri: string }; document: { uri: string } };
  writeFailures: Set<string>;
  writes: { content: string | Uint8Array; options?: unknown; uri: string }[];
};

const { testState } = jest.requireMock<{ testState: FileSystemTestState }>('expo-file-system');

describe('fileStorage', () => {
  let onFileChange: jest.Mock;
  let unsubscribe: () => void;

  beforeEach(() => {
    onFileChange = jest.fn();
    unsubscribe = subscribeDataApiChanges(onFileChange);
    testState.contents.clear();
    testState.copies.length = 0;
    testState.directories.clear();
    testState.failures.clear();
    testState.files.clear();
    testState.writeFailures.clear();
    testState.writes.length = 0;
    testState.paths.document.uri = 'file:///documents/';
  });

  afterEach(() => {
    unsubscribe();
    jest.restoreAllMocks();
  });

  test('adopts only staged files without a second copy, preserving case and extensions', async () => {
    const signal = new AbortController().signal;
    const original = {
      id: '00000000-0000-7000-8000-000000000002',
      libraryFileId: 'library-file',
      filename: 'before.bin',
      mediaType: 'application/octet-stream',
      size: 10000000,
      updatedAt: 41,
    };
    const tree = {
      workspaceId: 'p',
      attributes: new Map(),
      folders: new Map([
        ['nested/dir', 'd'],
        ['', 'p'],
        ['nested', 'n'],
      ]),
      files: new Map([['nested/dir/big', original]]),
    };
    jest.spyOn(fileLibraryService, 'workspaceTree').mockResolvedValue(tree);
    const commit = jest.spyOn(fileLibraryService, 'publishWorkspace').mockResolvedValue([]);
    const mount = await openWorkspaceFiles('p', signal);
    expect(mount.entries).toEqual([
      { path: 'nested' },
      { path: 'nested/dir' },
      { path: 'nested/dir/big', size: original.size, revision: 41 },
    ]);
    expect(mount.sources).toEqual(['', '', expect.stringContaining(original.id + '.bin')]);
    expect(testState.copies).toHaveLength(0);
    const uri = 'file:///scratch/7';
    const bytes = Uint8Array.of(0, 255, 128, 1);
    testState.files.set(uri, bytes.length);
    testState.contents.set(uri, bytes);
    await mount.publish(['out'], [{ path: 'out/Icon.PNG', uri, size: bytes.length }]);
    expect(commit).toHaveBeenCalledWith(
      tree,
      ['out'],
      [
        {
          path: 'out/Icon.PNG',
          entry: expect.objectContaining({
            filename: 'Icon.PNG',
            mediaType: 'image/png',
            size: 4,
            provenance: 'generated',
          }),
        },
      ],
      signal,
      undefined,
      undefined,
    );
    expect(testState.copies).toHaveLength(0);
    expect(testState.files.has(uri)).toBe(false);
    expect(
      testState.contents.get(managedFileForEntry(commit.mock.calls[0]![2][0]!.entry).uri),
    ).toEqual(bytes);
    expect(testState.writes).toHaveLength(0);
  });

  function checkpointDisk(directory: string, interruptAt: string) {
    const diskFiles = new Map([[directory + '/committed', '32']]);
    jest.mocked(disk.getInfoAsync).mockImplementation(async (uri) =>
      diskFiles.has(uri)
        ? {
            exists: true,
            uri,
            size: diskFiles.get(uri)!.length,
            isDirectory: false,
            modificationTime: 1,
          }
        : { exists: false, uri, isDirectory: false },
    );
    jest.mocked(disk.writeAsStringAsync).mockImplementation(async (uri, data) => {
      diskFiles.set(uri, data);
    });
    jest.mocked(disk.readAsStringAsync).mockImplementation(async (uri) => diskFiles.get(uri)!);
    jest.mocked(disk.deleteAsync).mockImplementation(async (uri) => {
      diskFiles.delete(uri);
    });
    let interrupt = true;
    jest.mocked(disk.moveAsync).mockImplementation(async ({ from, to }) => {
      if (interrupt && to === interruptAt) throw new Error('power loss');
      diskFiles.set(to, diskFiles.get(from)!);
      diskFiles.delete(from);
    });

    return {
      diskFiles,
      resume() {
        interrupt = false;
      },
    };
  }

  test.each(['committed', 'project.img'])(
    'recovers a standalone packed disk after interruption at %s',
    async (name) => {
      const directory = 'file:///standalone';
      const { diskFiles, resume } = checkpointDisk(directory, directory + '/' + name);
      const old = directory + '/project.img';
      diskFiles.set(old, 'a'.repeat(32));
      diskFiles.set(directory + '/compact.img', 'packed');
      await expect(publishWorkspaceCompaction(directory, 6)).rejects.toThrow('power loss');
      expect(diskFiles.has(directory + '/publication.json')).toBe(true);
      expect(diskFiles.get(directory + '/committed')).toBe('32');
      resume();
      await recoverWorkspacePublication(directory);
      await recoverWorkspacePublication(directory);
      expect(diskFiles).toEqual(
        new Map([
          [old, 'packed'],
          [directory + '/committed', '6'],
        ]),
      );
    },
  );

  test.each([
    [true, false],
    [true, true],
    [false, false],
    [false, true],
  ])(
    'repairs interrupted file publication using the database decision (%s), with compaction (%s)',
    async (committed, compact) => {
      const db = createServiceTestDatabase();
      try {
        const library = new FileLibraryService(db.dbService);
        const folder = await library.createFolder(null, 'Project');
        jest
          .spyOn(fileLibraryService, 'workspaceTree')
          .mockImplementation((...args) => library.workspaceTree(...args));
        jest
          .spyOn(fileLibraryService, 'hasWorkspacePublication')
          .mockImplementation((token) => library.hasWorkspacePublication(token));
        jest
          .spyOn(fileLibraryService, 'publishWorkspace')
          .mockImplementation((...args) => library.publishWorkspace(...args));
        jest.spyOn(fileEntryService, 'findAvailableByIds').mockResolvedValue([]);
        const directory = 'file:///state';
        const marker = directory + '/committed';
        const receipt = directory + '/publication.json';
        const { diskFiles, resume } = checkpointDisk(directory, marker);
        if (compact) diskFiles.set(directory + '/exchange/3', 'a'.repeat(64));
        const mount = await openWorkspaceFiles(folder.id, new AbortController().signal);
        if (!committed) {
          jest.mocked<() => string>(v7).mockReturnValueOnce('00000000-0000-7000-8000-000000000002');
          await library.createFolder(folder.id, 'data.bin');
        }
        const uri = 'file:///scratch/1';
        testState.files.set(uri, 3);
        await expect(
          mount.publish([], [{ path: 'data.bin', uri, size: 3 }], {
            length: 64,
            ...(compact ? { compactSlot: 3 } : {}),
            directory,
            edits: [],
          }),
        ).rejects.toThrow();
        expect(diskFiles.get(marker)).toBe('32');
        expect(diskFiles.has(receipt)).toBe(true);
        const blob = managedFileForEntry({
          id: '00000000-0000-7000-8000-000000000001',
          filename: 'data.bin',
        });
        expect(blob.exists).toBe(true);
        resume();
        await recoverWorkspacePublication(directory);
        await recoverWorkspacePublication(directory);
        expect(diskFiles.has(receipt)).toBe(false);
        expect(blob.exists).toBe(committed);
        expect(diskFiles.has(directory + '/compact.img')).toBe(false);
        if (compact && committed)
          expect(diskFiles.get(directory + '/project.img')).toHaveLength(64);
        expect(diskFiles.get(marker)).toBe(committed ? '64' : '32');
        const reopened = await openWorkspaceFiles(folder.id, new AbortController().signal);
        if (committed) expect(testState.files.get(reopened.sources[0]!)).toBe(3);
        else expect(reopened.sources).toEqual(['']);
      } finally {
        db.sqlite.close();
      }
    },
  );

  test('mounts only live input revisions and keeps duplicate names distinguishable', async () => {
    const row = FileEntrySchema.parse({
      id: '00000000-0000-7000-8000-000000000001',
      filename: 'x.bin',
      mediaType: 'application/octet-stream',
      size: 4,
      createdAt: 1,
      updatedAt: 8,
      provenance: 'generated',
    });
    const other = { ...row, id: '00000000-0000-7000-8000-000000000002' };
    jest.spyOn(fileEntryService, 'findAvailableByIds').mockResolvedValue([other, row]);
    const inputs = [row, other].map(({ id, updatedAt, size, mediaType, filename }) => ({
      fileEntryId: id,
      revision: updatedAt,
      size,
      mediaType,
      name: filename,
    }));
    const { entries, sources } = await openWorkspaceAttachments(inputs);
    expect(entries.map(({ path }) => path)).toEqual(['x.bin', '2-x.bin']);
    expect(sources[0]).toContain(row.id);
    await expect(openWorkspaceAttachments([{ ...inputs[0]!, revision: 2 }])).rejects.toMatchObject({
      status: 409,
    });
  });

  test('a root entry check agrees with the mount for active folders, files and trash', async () => {
    const db = createServiceTestDatabase();
    try {
      const library = new FileLibraryService(db.dbService);
      const project = await library.createFolder(null, 'Project');
      jest
        .mocked<() => string>(v7)
        .mockReturnValueOnce('00000000-0000-7000-8000-000000000002')
        .mockReturnValueOnce('00000000-0000-7000-8000-000000000003')
        .mockReturnValueOnce('00000000-0000-7000-8000-000000000004');
      const nested = await library.createFolder(project.id, 'nested');
      await library.createFolder(nested.id, 'node_modules');
      const exists = () => library.hasWorkspaceEntry(project.id, 'node_modules');
      expect(await exists()).toBe(false);
      const modules = await library.createFolder(project.id, 'node_modules');
      expect(await exists()).toBe(true);
      await library.trashFolder(modules.id);
      expect(await exists()).toBe(false);
    } finally {
      db.sqlite.close();
    }
  });

  test('a fresh mount resolves published binary bytes from the library after scratch cleanup', async () => {
    const db = createServiceTestDatabase();
    try {
      const library = new FileLibraryService(db.dbService);
      const folder = await library.createFolder(null, 'Project');
      jest
        .spyOn(fileLibraryService, 'workspaceTree')
        .mockImplementation((...args) => library.workspaceTree(...args));
      jest
        .spyOn(fileLibraryService, 'publishWorkspace')
        .mockImplementation((...args) => library.publishWorkspace(...args));
      const signal = new AbortController().signal;
      const mount = await openWorkspaceFiles(folder.id, signal);
      const uri = 'file:///scratch/1';
      const bytes = Uint8Array.of(0, 255, 128, 0, 1);
      testState.files.set(uri, bytes.length);
      testState.contents.set(uri, bytes);
      const [published] = await mount.publish([], [{ path: 'data.bin', uri, size: bytes.length }]);
      expect(testState.files.has(uri)).toBe(false);
      const reopened = await openWorkspaceFiles(folder.id, signal);
      expect(reopened.entries).toEqual([
        { path: 'data.bin', size: bytes.length, revision: published.updatedAt },
      ]);
      expect(await library.hasWorkspaceEntry(folder.id, 'data.bin')).toBe(true);
      expect(reopened.sources[0]).toContain('/Data/Files/' + published.id + '.bin');
      expect(testState.contents.get(reopened.sources[0])).toEqual(bytes);
      expect((await library.list({ folderId: folder.id })).items[0].entry.id).toBe(published.id);
    } finally {
      db.sqlite.close();
    }
  });

  test.each(['short', 'conflict'])(
    'discards unpublished blobs on a %s project write',
    async (failure) => {
      jest.spyOn(fileLibraryService, 'workspaceTree').mockResolvedValue({
        workspaceId: 'p',
        folders: new Map(),
        files: new Map(),
        attributes: new Map(),
      });
      const publish = jest
        .spyOn(fileLibraryService, 'publishWorkspace')
        .mockRejectedValue(new Error('conflict'));
      const mount = await openWorkspaceFiles('p', new AbortController().signal);
      const uri = 'file:///scratch/7';
      testState.files.set(uri, 1);
      await expect(
        mount.publish([], [{ path: 'a.bin', uri, size: failure === 'short' ? 3 : 1 }]),
      ).rejects.toThrow(failure === 'short' ? 'Incomplete' : 'conflict');
      expect(publish).toHaveBeenCalledTimes(failure === 'short' ? 0 : 1);
      expect([...testState.files.keys()]).toEqual([]);
    },
  );

  test('copies files with a normalized extension and records their actual size', async () => {
    testState.files.set('file:///picker/brief.PDF', 42);
    const entries = createEntryStore();

    const entry = await importFile(entries, 'file:///picker/brief.PDF', 'Quarterly Brief.PDF');

    expect(entry).toEqual({
      createdAt: 1,
      filename: 'Quarterly Brief.pdf',
      id: '00000000-0000-7000-8000-000000000001',
      mediaType: 'application/pdf',
      provenance: 'imported',
      size: 42,
      updatedAt: 1,
    });
    expect(entries.create).toHaveBeenCalledWith(
      {
        filename: 'Quarterly Brief.pdf',
        id: '00000000-0000-7000-8000-000000000001',
        mediaType: 'application/pdf',
        provenance: 'imported',
        size: 42,
      },
      undefined,
    );
    expect(
      testState.files.has('file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.pdf'),
    ).toBe(true);
    expect(onFileChange).toHaveBeenCalledTimes(1);
  });

  test('stores extensionless files without a trailing dot', async () => {
    testState.files.set('file:///picker/README', 7);

    const entry = await importFile(createEntryStore(), 'file:///picker/README', 'README');

    expect(entry).toEqual(expect.objectContaining({ filename: 'README' }));
    expect(
      testState.files.has('file:///documents/Data/Files/00000000-0000-7000-8000-000000000001'),
    ).toBe(true);
  });

  test.each(['text'] as const)(
    'discards unregistered %s when cancelled after writing a new file',
    async (source) => {
      const entries = createEntryStore();
      const controller = new AbortController();
      const cancelled = new Error('cancelled');
      const creating = createInternalEntry(
        entries,
        {
          source,
          data: 'draft',
          mediaType: 'text/plain',
          name: 'draft.txt',
          provenance: 'generated',
        },
        controller.signal,
      );

      expect(testState.writes).toHaveLength(1);
      controller.abort(cancelled);

      await expect(creating).rejects.toBe(cancelled);
      expect(entries.create).not.toHaveBeenCalled();
      expect(testState.files.size).toBe(0);
      expect(onFileChange).not.toHaveBeenCalled();
    },
  );

  test.each(['text'] as const)(
    'cleans up %s when entry creation rejects cancellation from its transaction',
    async (source) => {
      const controller = new AbortController();
      const cancelled = new Error('cancelled');
      const entries = {
        create: async (_values: unknown, signal?: AbortSignal) => {
          controller.abort(cancelled);
          signal?.throwIfAborted();
          return internalEntry();
        },
      };

      await expect(
        createInternalEntry(
          entries,
          {
            source,
            data: 'draft',
            mediaType: 'text/plain',
            name: 'draft.txt',
            provenance: 'generated',
          },
          controller.signal,
        ),
      ).rejects.toBe(cancelled);
      expect(testState.files.size).toBe(0);
      expect(onFileChange).not.toHaveBeenCalled();
    },
  );

  test('uses the source extension when a camera display name has none', async () => {
    testState.files.set('file:///camera/IMG_0001.JPG', 128);

    const entry = await importFile(createEntryStore(), 'file:///camera/IMG_0001.JPG', 'Photo');

    expect(entry).toEqual(expect.objectContaining({ filename: 'Photo.jpg' }));
  });

  test('folds an unsafe extension into the filename so writes and reads agree', async () => {
    testState.files.set('file:///picker/report', 9);
    const entries = createEntryStore();

    const entry = await createInternalEntry(entries, {
      name: 'report.final version',
      provenance: 'imported',
      source: 'uri',
      uri: 'file:///picker/report',
    });

    expect(entry.filename).toBe('report.final version');
    const extensionlessUri = 'file:///documents/Data/Files/00000000-0000-7000-8000-000000000001';
    expect(testState.files.has(extensionlessUri)).toBe(true);
    expect(getInternalFileUri(entry)).toBe(extensionlessUri);
  });

  test('resolves the media type from the picker, then the source file, then the fallback', async () => {
    testState.files.set('file:///camera/IMG_0001.jpg', 8);
    testState.files.set('file:///picker/unknown.bin', 8);
    const entries = createEntryStore();

    const fromSource = await createInternalEntry(entries, {
      provenance: 'imported',
      source: 'uri',
      uri: 'file:///camera/IMG_0001.jpg',
    });
    expect(fromSource.mediaType).toBe('image/jpeg');

    const fromInput = await createInternalEntry(entries, {
      mediaType: 'image/heic',
      provenance: 'imported',
      source: 'uri',
      uri: 'file:///camera/IMG_0001.jpg',
    });
    expect(fromInput.mediaType).toBe('image/heic');

    const fallback = await createInternalEntry(entries, {
      provenance: 'imported',
      source: 'uri',
      uri: 'file:///picker/unknown.bin',
    });
    expect(fallback.mediaType).toBe('application/octet-stream');
  });

  test('rebuilds managed paths from the current document directory', () => {
    const entry = {
      filename: 'image.png',
      id: '00000000-0000-7000-8000-000000000001',
    } as Pick<FileEntry, 'filename' | 'id'>;
    testState.files.set(
      'file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.png',
      10,
    );
    expect(getInternalFileUri(entry)).toBe(
      'file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.png',
    );

    testState.paths.document.uri = 'file:///new-sandbox/Documents/';
    testState.files.set(
      'file:///new-sandbox/Documents/Data/Files/00000000-0000-7000-8000-000000000001.png',
      10,
    );
    expect(getInternalFileUri(entry)).toBe(
      'file:///new-sandbox/Documents/Data/Files/00000000-0000-7000-8000-000000000001.png',
    );
  });

  test('resolves persisted entries against the current document directory', async () => {
    const entries = createEntryStore();
    const entry = FileEntrySchema.parse({
      createdAt: 1,
      filename: 'image.png',
      id: '00000000-0000-7000-8000-000000000001',
      mediaType: 'image/png',
      provenance: 'imported',
      size: 10,
      updatedAt: 1,
    });
    entries.stored.set(entry.id, entry);
    testState.paths.document.uri = 'file:///new-sandbox/Documents/';
    const uri = 'file:///new-sandbox/Documents/Data/Files/00000000-0000-7000-8000-000000000001.png';
    testState.files.set(uri, 10);

    await expect(resolveFileEntry(entries, entry.id)).resolves.toEqual({ entry, uri });
    await expect(getFileUri(entries, entry.id)).resolves.toBe(uri);
  });

  test('writes generated base64 and persists its internal entry', async () => {
    const write = jest.spyOn(File.prototype, 'write');
    const writeSync = jest.spyOn(File.prototype, 'writeSync');
    const entries = createEntryStore();
    const entry = await createInternalEntry(entries, {
      data: 'data:image/png;base64,AAAA',
      mediaType: 'image/png',
      provenance: 'generated',
      source: 'base64',
    });

    expect(entry).toEqual(
      expect.objectContaining({
        filename: 'painting-00000000-0000-7000-8000-000000000001.png',
        mediaType: 'image/png',
        provenance: 'generated',
        size: 4,
      }),
    );
    expect(testState.writes).toEqual([
      expect.objectContaining({ content: 'AAAA', options: { encoding: 'base64' } }),
    ]);
    expect(write).toHaveBeenCalledWith('AAAA', { encoding: 'base64' });
    expect(writeSync).not.toHaveBeenCalled();
    expect(onFileChange).toHaveBeenCalledTimes(1);
  });

  test('discards a 0-byte image before creating its entry', async () => {
    const entries = createEntryStore();
    await expect(
      createInternalEntry(entries, {
        data: 'data:image/png;base64,',
        mediaType: 'image/png',
        provenance: 'generated',
        source: 'base64',
      }),
    ).rejects.toThrow('Internal image file is empty after write');

    expect(entries.create).not.toHaveBeenCalled();
    expect(testState.files.size).toBe(0);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('copies a generated local file with the declared Office type and generated provenance', async () => {
    testState.files.set('file:///cache/OfficeJobs/output.docx', 6);
    const entries = createEntryStore();
    const folderId = '00000000-0000-7000-8000-000000000009';
    const entry = await createInternalEntry(entries, {
      source: 'uri',
      uri: 'file:///cache/OfficeJobs/output.docx',
      name: 'report.docx',
      provenance: 'generated',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      folderId,
      workspaceFolderId: folderId,
    });
    expect(entries.create).toHaveBeenCalledWith(
      expect.objectContaining({ folderId, workspaceFolderId: folderId }),
      undefined,
    );
    expect(entry).toMatchObject({
      filename: 'report.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size: 6,
      provenance: 'generated',
    });
    expect(testState.files.has('file:///cache/OfficeJobs/output.docx')).toBe(true);
    expect(onFileChange).toHaveBeenCalledWith(
      expect.arrayContaining(['/files/library', `/files/entries/${entry.id}`]),
    );
  });

  test.each(['text/html', 'text/markdown'])(
    'publishes one verified %s write per create and rewrite without metadata copies',
    async (mediaType) => {
      const entries = createEntryStore();
      const onPreparedText = jest.fn();
      const entry = await createInternalEntry(entries, {
        source: 'text',
        name: 'note.md',
        data: 'Hello',
        mediaType,
        aiOperation: 'generate',
        provenance: 'generated',
        onPreparedText,
      });
      const store = {
        findByIdTx: async () => entry,
        assertCurrentTx: async () => undefined,
        updateSizeTx: async () => entry,
        withWriteTx: async (callback: (tx: object) => Promise<unknown>) => callback({}),
      };
      await rewriteInternalTextEntry(store as never, {
        id: entry.id,
        data: 'Edited',
        aiOperation: 'edit',
        onPreparedText,
      });
      await rewriteInternalTextEntry(store as never, {
        id: entry.id,
        data: 'Manual change',
        onPreparedText,
      });
      expect(testState.writes).toHaveLength(3);
      expect(testState.copies).toHaveLength(0);
      expect(readAiContentText(onPreparedText.mock.calls[2][0], mediaType)).toEqual(
        readAiContentText(onPreparedText.mock.calls[1][0], mediaType),
      );
      for (const [index, write] of testState.writes.entries()) {
        expect(write.uri).not.toContain('.metadata');
        expect(write.content).toBe(onPreparedText.mock.calls[index][0]);
        expect(readAiContentText(String(write.content), mediaType)).toMatchObject({
          ContentProducer: 'CherryStudio',
        });
      }
    },
  );

  test('writes text verbatim under the caller-provided filename', async () => {
    const entries = createEntryStore();

    const entry = await createInternalEntry(entries, {
      data: '# Report\n',
      mediaType: 'text/markdown',
      name: 'report.md',
      provenance: 'generated',
      source: 'text',
    });

    expect(entry).toEqual(
      expect.objectContaining({
        filename: 'report.md',
        mediaType: 'text/markdown',
        provenance: 'generated',
        size: 9,
      }),
    );
    // No encoding option: expo-file-system writes UTF-8 by default.
    expect(testState.writes).toEqual([
      {
        content: '# Report\n',
        options: undefined,
        uri: 'file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.md',
      },
    ]);
    expect(onFileChange).toHaveBeenCalledTimes(1);
  });

  test('forwards saveToLibrary: false and skips library invalidation for conversation-only bytes', async () => {
    const entries = createEntryStore();
    const bytes = Uint8Array.from([1, 2, 3]);

    const entry = await createInternalEntry(entries, {
      data: bytes,
      mediaType: 'image/png',
      name: 'chart.png',
      provenance: 'imported',
      saveToLibrary: false,
      source: 'bytes',
    });

    expect(entries.create).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: 'chart.png',
        mediaType: 'image/png',
        provenance: 'imported',
        saveToLibrary: false,
      }),
      undefined,
    );
    expect(onFileChange).toHaveBeenCalledWith([`/files/entries/${entry.id}`]);
  });

  test('rejects a text filename that escapes the managed directory', async () => {
    await expect(
      createInternalEntry(createEntryStore(), {
        data: 'x',
        mediaType: 'text/plain',
        name: '../escape.txt',
        provenance: 'generated',
        source: 'text',
      }),
    ).rejects.toThrow();

    expect(testState.writes).toEqual([]);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('removes a partially written text file on failure', async () => {
    const uri = 'file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.txt';
    testState.writeFailures.add(uri);

    await expect(
      createInternalEntry(createEntryStore(), {
        data: 'x',
        mediaType: 'text/plain',
        name: 'notes.txt',
        provenance: 'generated',
        source: 'text',
      }),
    ).rejects.toThrow('write failed');
    expect(testState.files.has(uri)).toBe(false);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('removes the text blob when FileEntry persistence fails', async () => {
    const entries = createEntryStore();
    entries.create.mockRejectedValueOnce(new Error('database failed'));

    await expect(
      createInternalEntry(entries, {
        data: 'x',
        mediaType: 'text/plain',
        name: 'notes.txt',
        provenance: 'generated',
        source: 'text',
      }),
    ).rejects.toThrow('database failed');

    expect(
      testState.files.has('file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.txt'),
    ).toBe(false);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('removes a partially written generated image on failure', async () => {
    const uri = 'file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.png';
    testState.writeFailures.add(uri);

    await expect(
      createInternalEntry(createEntryStore(), {
        data: 'AAAA',
        mediaType: 'image/png',
        provenance: 'generated',
        source: 'base64',
      }),
    ).rejects.toThrow('write failed');
    expect(testState.files.has(uri)).toBe(false);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('removes the managed blob when FileEntry persistence fails', async () => {
    testState.files.set('file:///picker/brief.txt', 42);
    const entries = createEntryStore();
    entries.create.mockRejectedValueOnce(new Error('database failed'));

    await expect(
      createInternalEntry(entries, {
        name: 'brief.txt',
        provenance: 'imported',
        source: 'uri',
        uri: 'file:///picker/brief.txt',
      }),
    ).rejects.toThrow('database failed');

    expect(
      testState.files.has('file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.txt'),
    ).toBe(false);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('keeps the managed blob when discarding its FileEntry fails', async () => {
    testState.files.set('file:///picker/brief.txt', 42);
    const entries = createEntryStore();
    const entry = await createInternalEntry(entries, {
      name: 'brief.txt',
      provenance: 'imported',
      source: 'uri',
      uri: 'file:///picker/brief.txt',
    });
    entries.delete.mockRejectedValueOnce(new Error('database failed'));
    onFileChange.mockClear();

    await discardInternalEntries(entries, [entry]);

    expect(
      testState.files.has('file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.txt'),
    ).toBe(true);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('hard-deletes an entry row, its file and its preview', async () => {
    const entry = internalEntry();
    const uri = `file:///documents/Data/Files/${entry.id}.txt`;
    const previewUri = `file:///cache/FilePreviewImages/${imageThumbnailCacheKey(entry)}`;
    testState.files.set(uri, entry.size);
    testState.files.set(previewUri, 1);
    const tx = {};
    const entries = {
      deleteTx: jest.fn(async () => undefined),
      findByIdTx: jest.fn(async () => entry),
      withWriteTx: jest.fn(async (callback: (value: unknown) => Promise<unknown>) => {
        const result = await callback(tx);
        expect(onFileChange).not.toHaveBeenCalled();
        return result;
      }),
    };

    await expect(deleteInternalEntry(entries as never, entry.id)).resolves.toBe(true);

    expect(entries.findByIdTx).toHaveBeenCalledWith(tx, entry.id, undefined);
    expect(entries.deleteTx).toHaveBeenCalledWith(tx, entry.id);
    expect(testState.files.has(uri)).toBe(false);
    expect(testState.files.has(previewUri)).toBe(false);
    expect(onFileChange).toHaveBeenCalledTimes(1);
  });

  test('discarding an entry also removes its preview', async () => {
    const entry = internalEntry();
    const uri = `file:///documents/Data/Files/${entry.id}.txt`;
    const previewUri = `file:///cache/FilePreviewImages/${imageThumbnailCacheKey(entry)}`;
    testState.files.set(uri, entry.size);
    testState.files.set(previewUri, 1);

    await discardInternalEntries(createEntryStore(), [entry]);

    expect(testState.files.has(uri)).toBe(false);
    expect(testState.files.has(previewUri)).toBe(false);
  });

  test('does not allow a writer to alter an imported upload source', async () => {
    const entry = internalEntry();
    const uri = `file:///documents/Data/Files/${entry.id}.txt`;
    testState.files.set(uri, entry.size);
    await expect(
      rewriteInternalTextEntry(
        {
          findByIdTx: async () => entry,
          withWriteTx: async (callback: (tx: unknown) => Promise<unknown>) => callback({}),
        } as never,
        {
          id: entry.id,
          data: 'changed',
        },
      ),
    ).rejects.toThrow('immutable');
    expect(testState.writes).toEqual([]);
    expect(testState.files.get(uri)).toBe(entry.size);
  });

  test('rewrites a draft text blob in place and records the new size', async () => {
    const entry = { ...internalEntry(), provenance: 'generated' as const };
    const uri = `file:///documents/Data/Files/${entry.id}.txt`;
    testState.files.set(uri, entry.size);
    const tx = {};
    const entries = {
      findByIdTx: jest.fn(async () => entry),
      assertCurrentTx: jest.fn(async () => undefined),
      updateSizeTx: jest.fn(async (_tx: unknown, id: string, size: number) => ({
        ...entry,
        id,
        size,
      })),
      withWriteTx: jest.fn(async (callback: (value: unknown) => Promise<unknown>) => {
        const result = await callback(tx);
        expect(onFileChange).not.toHaveBeenCalled();
        return result;
      }),
    };

    const rewritten = await rewriteInternalTextEntry(entries as never, {
      data: 'longer content',
      id: entry.id,
    });

    expect(testState.writes).toEqual([
      { content: 'longer content', options: undefined, uri: expect.stringMatching(/\.draft$/) },
    ]);
    expect(testState.files.get(uri)).toBe(14);
    expect([...testState.files.keys()].filter((path) => path.endsWith('.draft'))).toEqual([]);
    expect(entries.updateSizeTx).toHaveBeenCalledWith(tx, entry.id, 14);
    expect(rewritten.size).toBe(14);
    expect(onFileChange).toHaveBeenCalledTimes(1);
    expect(onFileChange).toHaveBeenCalledWith(
      expect.arrayContaining([`/files/entries/${entry.id}`]),
    );
  });

  test('forwards saveToLibrary guard to both assertCurrentTx checks during rewrite', async () => {
    const entry = {
      ...internalEntry(),
      provenance: 'generated' as const,
      isConversationOnly: true,
    };
    const uri = `file:///documents/Data/Files/${entry.id}.txt`;
    testState.files.set(uri, entry.size);
    const tx = {};
    const entries = {
      findByIdTx: jest.fn(async () => entry),
      assertCurrentTx: jest.fn(async () => undefined),
      updateSizeTx: jest.fn(async (_tx: unknown, id: string, size: number) => ({
        ...entry,
        id,
        size,
      })),
      withWriteTx: jest.fn(async (callback: (value: unknown) => Promise<unknown>) => callback(tx)),
    };

    await rewriteInternalTextEntry(entries as never, {
      data: 'updated',
      id: entry.id,
      expectedName: entry.filename,
      saveToLibrary: false,
    });

    expect(entries.assertCurrentTx).toHaveBeenCalledTimes(2);
    expect(entries.assertCurrentTx).toHaveBeenNthCalledWith(
      1,
      tx,
      entry.id,
      expect.objectContaining({ saveToLibrary: false }),
    );
    expect(entries.assertCurrentTx).toHaveBeenNthCalledWith(
      2,
      tx,
      entry.id,
      expect.objectContaining({ saveToLibrary: false }),
    );
  });

  test('refuses to rewrite a draft whose bytes are missing', async () => {
    const entry = { ...internalEntry(), provenance: 'generated' as const };
    const entries = {
      findByIdTx: jest.fn(async () => entry),
      assertCurrentTx: jest.fn(async () => undefined),
      updateSizeTx: jest.fn(),
      withWriteTx: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback({})),
    };

    await expect(
      rewriteInternalTextEntry(entries as never, { data: 'x', id: entry.id }),
    ).rejects.toThrow('Draft file bytes are missing');
    expect(testState.writes).toEqual([]);
    expect(entries.updateSizeTx).not.toHaveBeenCalled();
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('rejects a revision changed during draft preparation without overwriting the original bytes', async () => {
    const entry = { ...internalEntry(), provenance: 'generated' as const };
    const uri = `file:///documents/Data/Files/${entry.id}.txt`;
    await new File(uri).write('old');
    const writing = Promise.withResolvers<void>();
    const finishWrite = Promise.withResolvers<void>();
    const conflict = new Error('The draft changed. Read it again before editing.');
    let currentUpdatedAt = entry.updatedAt;
    let activeWrites = 0;
    const entries = {
      findByIdTx: jest.fn(async () => ({ ...entry, updatedAt: currentUpdatedAt })),
      assertCurrentTx: jest.fn(async (_tx, _id, { baseUpdatedAt }) => {
        if (baseUpdatedAt !== undefined && baseUpdatedAt !== currentUpdatedAt) throw conflict;
      }),
      updateSizeTx: jest.fn(),
      withWriteTx: jest.fn(async (callback: (tx: object) => Promise<unknown>) => {
        activeWrites++;
        try {
          return await callback({});
        } finally {
          activeWrites--;
        }
      }),
    };
    const write = File.prototype.write;
    const slowWrite = jest.spyOn(File.prototype, 'write').mockImplementationOnce(async function (
      this: File,
      ...args
    ) {
      writing.resolve();
      await finishWrite.promise;
      await write.call(this, ...args);
    });
    try {
      const rewrite = rewriteInternalTextEntry(entries as never, {
        id: entry.id,
        data: 'new',
        expectedName: entry.filename,
        folderId: null,
      });
      const result = expect(rewrite).rejects.toBe(conflict);
      await writing.promise;
      expect(activeWrites).toBe(0);
      await entries.withWriteTx(async () => {
        currentUpdatedAt++;
      });
      finishWrite.resolve();
      await result;
      expect(entries.findByIdTx).toHaveBeenCalledTimes(2);
      expect(entries.assertCurrentTx).toHaveBeenLastCalledWith(expect.anything(), entry.id, {
        baseUpdatedAt: entry.updatedAt,
        expectedName: entry.filename,
        folderId: null,
        workspaceFolderId: undefined,
      });
      expect(entries.updateSizeTx).not.toHaveBeenCalled();
      expect(testState.contents.get(uri)).toBe('old');
      expect(testState.copies).toEqual([]);
      expect([...testState.files.keys()]).toEqual([uri]);
      expect(onFileChange).not.toHaveBeenCalled();
    } finally {
      finishWrite.resolve();
      slowWrite.mockRestore();
    }
  });

  test('does not rewrite a draft when cancelled while its entry lookup is pending', async () => {
    const entry = { ...internalEntry(), provenance: 'generated' as const };
    const uri = `file:///documents/Data/Files/${entry.id}.txt`;
    testState.files.set(uri, entry.size);
    let finishLookup!: (value: FileEntry) => void;
    const lookup = new Promise<FileEntry>((resolve) => {
      finishLookup = resolve;
    });
    const entries = {
      findByIdTx: jest.fn(() => lookup),
      assertCurrentTx: jest.fn(async () => undefined),
      updateSizeTx: jest.fn(),
      withWriteTx: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback({})),
    };
    const controller = new AbortController();
    const cancelled = new Error('cancelled');
    const rewriting = rewriteInternalTextEntry(
      entries as never,
      { data: 'late edit', id: entry.id },
      controller.signal,
    );

    expect(entries.findByIdTx).toHaveBeenCalled();
    controller.abort(cancelled);
    finishLookup(entry);

    await expect(rewriting).rejects.toBe(cancelled);
    expect(testState.writes).toEqual([]);
    expect(testState.files.get(uri)).toBe(entry.size);
    expect(entries.updateSizeTx).not.toHaveBeenCalled();
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('finishes recording a draft size when cancelled after its bytes were written', async () => {
    const entry = { ...internalEntry(), provenance: 'generated' as const };
    const uri = `file:///documents/Data/Files/${entry.id}.txt`;
    testState.files.set(uri, entry.size);
    const controller = new AbortController();
    const entries = {
      findByIdTx: jest.fn(async () => entry),
      assertCurrentTx: jest.fn(async () => undefined),
      updateSizeTx: jest.fn(async (_tx: unknown, _id: string, size: number) => {
        expect(testState.writes).toHaveLength(1);
        controller.abort();
        return { ...entry, size };
      }),
      withWriteTx: jest.fn(async (callback: (value: unknown) => Promise<unknown>) => callback({})),
    };

    await expect(
      rewriteInternalTextEntry(
        entries as never,
        { data: 'longer content', id: entry.id },
        controller.signal,
      ),
    ).resolves.toMatchObject({ size: 14 });
    expect(testState.files.get(uri)).toBe(14);
    expect(onFileChange).toHaveBeenCalledWith(
      expect.arrayContaining([`/files/entries/${entry.id}`]),
    );
  });

  test('reports a missing entry row without deleting anything', async () => {
    const entry = internalEntry();
    const entries = {
      deleteTx: jest.fn(async () => undefined),
      findByIdTx: jest.fn(async () => null),
      withWriteTx: jest.fn(async (callback: (value: unknown) => Promise<unknown>) => callback({})),
    };

    await expect(deleteInternalEntry(entries as never, entry.id)).resolves.toBe(false);
    expect(entries.deleteTx).not.toHaveBeenCalled();
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('notifies only after a create commits and supports unsubscribing', async () => {
    const entry = internalEntry();
    let commit!: () => void;
    const committed = new Promise<void>((resolve) => {
      commit = resolve;
    });
    let started!: () => void;
    const persisting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const controller = new AbortController();
    const entries = {
      create: async () => {
        started();
        await committed;
        return entry;
      },
    };
    const creating = createInternalEntry(
      entries,
      {
        data: 'text',
        mediaType: 'text/plain',
        name: entry.filename,
        provenance: 'generated',
        source: 'text',
      },
      controller.signal,
    );

    await persisting;
    expect(onFileChange).not.toHaveBeenCalled();
    // Creation has passed its final check and is committing: cancellation
    // must not make storage unlink bytes for a successfully registered entry.
    controller.abort();
    commit();
    await creating;
    expect(testState.files.has(`file:///documents/Data/Files/${entry.id}.txt`)).toBe(true);
    expect(onFileChange).toHaveBeenCalledTimes(1);

    unsubscribe();
    await discardInternalEntries(createEntryStore(), [entry]);
    expect(onFileChange).toHaveBeenCalledTimes(1);
  });

  test('does not notify when a delete or rewrite transaction rolls back', async () => {
    const entry = { ...internalEntry(), provenance: 'generated' as const };
    testState.files.set(`file:///documents/Data/Files/${entry.id}.txt`, entry.size);
    const entries = {
      findById: jest.fn(async () => entry),
      withWriteTx: jest.fn(async () => {
        throw new Error('transaction failed');
      }),
    };

    await expect(deleteInternalEntry(entries as never, entry.id)).rejects.toThrow(
      'transaction failed',
    );
    await expect(
      rewriteInternalTextEntry(entries as never, { data: 'new text', id: entry.id }),
    ).rejects.toThrow('transaction failed');
    expect(onFileChange).not.toHaveBeenCalled();
  });

  test('resolves a local image as a data URL, falling back to the file type', async () => {
    await expect(imageUriToDataUrl('file:///picker/photo.jpg', 'unknown')).resolves.toBe(
      'data:image/jpeg;base64,encoded',
    );
  });

  test('reads local file bytes without projecting a path into the result', async () => {
    await expect(readFileUriBytes('file:///documents/Data/Files/file.txt')).resolves.toEqual(
      Uint8Array.from([116, 101, 120, 116]),
    );
  });

  test('deletes only an existing managed blob', () => {
    const uri = 'file:///documents/Data/Files/00000000-0000-7000-8000-000000000001.png';
    testState.files.set(uri, 1);
    const entry = {
      filename: 'image.png',
      id: '00000000-0000-7000-8000-000000000001',
    } as Pick<FileEntry, 'filename' | 'id'>;

    expect(deleteInternalFile(entry)).toBe(true);
    expect(testState.files.has(uri)).toBe(false);
    expect(deleteInternalFile(entry)).toBe(false);
  });
});

function createEntryStore() {
  const stored = new Map<string, FileEntry>();
  const create = jest.fn(
    async (values: Parameters<FileEntryService['create']>[0]): Promise<FileEntry> => {
      const entry = FileEntrySchema.parse({
        id: values.id,
        filename: values.filename,
        mediaType: values.mediaType,
        size: values.size,
        provenance: values.provenance,
        createdAt: 1,
        updatedAt: 1,
      });
      stored.set(entry.id, entry);
      return entry;
    },
  );
  const deleteEntry = jest.fn(async (id: string) => {
    stored.delete(id);
  });

  return {
    create,
    delete: deleteEntry,
    findById: jest.fn(async (id: string) => stored.get(id) ?? null),
    stored,
  };
}

function importFile(entries: Parameters<typeof createInternalEntry>[0], uri: string, name: string) {
  return createInternalEntry(entries, {
    mediaType: 'application/octet-stream',
    name,
    provenance: 'imported',
    source: 'uri',
    uri,
  });
}

function internalEntry(): FileEntry {
  return FileEntrySchema.parse({
    createdAt: 1,
    filename: 'notes.txt',
    id: '00000000-0000-7000-8000-000000000001',
    mediaType: 'text/plain',
    provenance: 'imported',
    size: 12,
    updatedAt: 1,
  });
}
