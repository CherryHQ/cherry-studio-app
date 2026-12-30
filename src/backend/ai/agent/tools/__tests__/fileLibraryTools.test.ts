import type { FileLibraryService } from '@/backend/data/services/fileLibrary';
import { parseAnydocDocument } from '@/backend/services/file/readers/document/anydocParser';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { FileEntryId } from '@/shared/data/types/file';

import type { ManagedFileFact, ManagedFileResolver } from '../../resources/managedFileResolver';
import type { RuntimeJsonValue, RuntimeTool } from '../../runtime';
import { createFileLibraryTools, createSearchFileContentTool } from '../file/library';
import {
  createReadFileContentReader,
  createReadFileTool,
  READ_FILE_MAX_CACHED_BYTES,
  READ_FILE_MAX_SOURCE_BYTES,
} from '../file/read';
import { WorkspaceFileAccess } from '../workspaceFileAccess';

jest.mock('@/backend/services/file/readers/document/anydocParser', () => ({
  ANYDOC_PARSER_VERSION: '0.4.1',
  parseAnydocDocument: jest.fn(),
}));

const FILE_ID = '00000000-0000-7000-8000-000000000001' as FileEntryId;
const OTHER_ID = '00000000-0000-7000-8000-000000000002' as FileEntryId;
const input = { file_entry_id: FILE_ID };
const converted = (text: string) => ({
  status: 'ok' as const,
  ir: { text },
  warnings: [],
  assets: [],
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(parseAnydocDocument).mockResolvedValue(converted('body'));
});

function setup() {
  const source: ManagedFileFact = {
    fileEntryId: FILE_ID,
    revision: 1,
    mediaType: 'application/rtf',
    name: 'report.rtf',
    size: 1,
  };
  const files = {
    resolveAvailable: jest.fn(async () => new Map([[FILE_ID, source]])),
    readAsBytes: jest.fn<
      ReturnType<ManagedFileResolver['readAsBytes']>,
      Parameters<ManagedFileResolver['readAsBytes']>
    >(async () => Uint8Array.of(1)),
    readAsDataUrl: jest.fn(async () => undefined),
    readDocumentText: jest.fn<
      ReturnType<ManagedFileResolver['readDocumentText']>,
      Parameters<ManagedFileResolver['readDocumentText']>
    >(async () => undefined),
    readImageText: jest.fn(async () => undefined),
  } satisfies ManagedFileResolver;
  const approveLibraryRead = jest.fn();
  const access = { folderId: null, approveLibraryRead } as unknown as WorkspaceFileAccess;
  const reader = (readContent?: ReturnType<typeof createReadFileContentReader>) =>
    createFileLibraryTools(access, files, 'anydoc', undefined, true, readContent).find(
      (tool) => tool.providerName === 'library_read_file',
    )!;
  return { files, source, approveLibraryRead, reader, tool: reader() };
}

function execute(
  tool: RuntimeTool,
  args: RuntimeJsonValue = input,
  signal = new AbortController().signal,
  toolCallId = 'call-1',
) {
  return tool.execute({ input: args, signal, toolCallId, turnId: 'turn-1' });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('library windows reuse one whole-document parse and concatenate to the original JSON', async () => {
  const { files, tool, approveLibraryRead } = setup();
  const first = await execute(tool, { ...input, max_characters: 5 });
  const second = await execute(tool, { ...input, offset: 5 });

  expect((first.value as { text: string }).text + (second.value as { text: string }).text).toBe(
    JSON.stringify({ text: 'body' }),
  );
  expect(second.value).toMatchObject({ status: 'ok', fileEntryId: FILE_ID, revision: 1 });
  expect(files.readAsBytes).toHaveBeenCalledTimes(1);
  expect(parseAnydocDocument).toHaveBeenCalledTimes(1);
  expect(files.resolveAvailable).toHaveBeenCalledTimes(2);
  expect(approveLibraryRead).toHaveBeenCalledTimes(2);
});

test('cached content stays unavailable after the managed file disappears', async () => {
  const { files, tool, approveLibraryRead } = setup();
  await execute(tool);
  files.resolveAvailable.mockResolvedValueOnce(new Map());
  expect((await execute(tool)).value).toMatchObject({
    status: 'error',
    message: 'The managed file is unavailable.',
  });
  expect(approveLibraryRead).toHaveBeenCalledTimes(1);
});

test('cancellation during live availability resolution cannot return or approve cached content', async () => {
  const { files, tool, source, approveLibraryRead } = setup();
  await execute(tool);
  const controller = new AbortController();
  files.resolveAvailable.mockImplementationOnce(async () => {
    controller.abort(new Error('stopped'));
    return new Map([[FILE_ID, source]]);
  });
  await expect(execute(tool, input, controller.signal)).rejects.toThrow('stopped');
  await expect(execute(tool, input, controller.signal)).rejects.toThrow('stopped');
  expect(files.resolveAvailable).toHaveBeenCalledTimes(2);
  expect(approveLibraryRead).toHaveBeenCalledTimes(1);
});

test('same-name versions have separate content and only the last document is retained', async () => {
  const { files, tool, source } = setup();
  files.resolveAvailable.mockResolvedValue(
    new Map([
      [FILE_ID, source],
      [OTHER_ID, { ...source, fileEntryId: OTHER_ID }],
    ]),
  );
  jest
    .mocked(parseAnydocDocument)
    .mockResolvedValueOnce(converted('first'))
    .mockResolvedValueOnce(converted('second'))
    .mockResolvedValueOnce(converted('first'));

  expect((await execute(tool)).value).toMatchObject({ text: '{"text":"first"}' });
  expect((await execute(tool, { file_entry_id: OTHER_ID })).value).toMatchObject({
    fileEntryId: OTHER_ID,
    text: '{"text":"second"}',
  });
  expect((await execute(tool)).value).toMatchObject({ text: '{"text":"first"}' });
  expect(files.readAsBytes).toHaveBeenCalledTimes(3);
});

test('a changed revision does not reuse an older parse of the same entry', async () => {
  const { tool, source } = setup();
  await execute(tool);
  source.revision = 2;
  jest.mocked(parseAnydocDocument).mockResolvedValueOnce(converted('new revision'));
  expect((await execute(tool)).value).toMatchObject({
    revision: 2,
    text: '{"text":"new revision"}',
  });
  expect(parseAnydocDocument).toHaveBeenCalledTimes(2);
});

test('read_file shares parsed content without gaining library authorization', async () => {
  const { files, reader } = setup();
  const readContent = createReadFileContentReader(files, 'anydoc');
  await execute(reader(readContent));
  const ids = new Set<string>();
  const direct = createReadFileTool(
    files,
    { fileEntryIds: ids },
    'anydoc',
    undefined,
    true,
    readContent,
  );
  expect((await execute(direct)).value).toMatchObject({ status: 'error' });
  expect(ids.size).toBe(0);
  expect(files.resolveAvailable).toHaveBeenCalledTimes(1);
  ids.add(FILE_ID);
  expect((await execute(direct)).value).toMatchObject({ status: 'ok', text: '{"text":"body"}' });
  ids.delete(FILE_ID);
  expect((await execute(direct)).value).toMatchObject({ status: 'error' });
  expect(files.readAsBytes).toHaveBeenCalledTimes(1);
  expect(parseAnydocDocument).toHaveBeenCalledTimes(1);
});

test('failed conversion is retried and only a successful read authorizes editing', async () => {
  const { files, tool, approveLibraryRead } = setup();
  jest.mocked(parseAnydocDocument).mockResolvedValueOnce({
    status: 'fallback',
    reason: 'parse-error',
    detail: 'invalid document',
  });
  expect((await execute(tool)).value).toMatchObject({ status: 'error', parser: 'anydoc' });
  expect(approveLibraryRead).not.toHaveBeenCalled();
  expect((await execute(tool)).value).toMatchObject({ status: 'ok' });
  await execute(tool);
  expect(files.readAsBytes).toHaveBeenCalledTimes(2);
  expect(parseAnydocDocument).toHaveBeenCalledTimes(2);
  expect(approveLibraryRead).toHaveBeenCalledTimes(2);
});

test('concurrent windows share parsing while either caller may cancel its own wait', async () => {
  const { files, tool } = setup();
  const started = deferred<void>();
  const native = deferred<Awaited<ReturnType<typeof parseAnydocDocument>>>();
  jest.mocked(parseAnydocDocument).mockImplementationOnce(() => {
    started.resolve();
    return native.promise;
  });
  const controller = new AbortController();
  const first = execute(tool, input, controller.signal, 'first');
  const second = execute(tool, { ...input, offset: 5 }, new AbortController().signal, 'second');
  await started.promise;
  const parseSignal = files.readAsBytes.mock.calls[0]![1];
  const stopped = expect(first).rejects.toThrow('stopped');
  controller.abort(new Error('stopped'));
  await stopped;
  expect(parseSignal.aborted).toBe(false);
  native.resolve(converted('body'));
  expect((await second).value).toMatchObject({ status: 'ok', text: 't":"body"}' });
  await execute(tool);
  expect(files.readAsBytes).toHaveBeenCalledTimes(1);
  expect(parseAnydocDocument).toHaveBeenCalledTimes(1);
});

test('cancelling all consumers aborts parsing and a later read starts fresh', async () => {
  const { files, tool } = setup();
  const started = deferred<void>();
  const native = deferred<Awaited<ReturnType<typeof parseAnydocDocument>>>();
  jest.mocked(parseAnydocDocument).mockImplementationOnce(() => {
    started.resolve();
    return native.promise;
  });
  const firstController = new AbortController();
  const secondController = new AbortController();
  const first = execute(tool, input, firstController.signal, 'first');
  const second = execute(tool, input, secondController.signal, 'second');
  await started.promise;
  const parseSignal = files.readAsBytes.mock.calls[0]![1];
  const firstStopped = expect(first).rejects.toThrow('first stopped');
  firstController.abort(new Error('first stopped'));
  await firstStopped;
  expect(parseSignal.aborted).toBe(false);
  const secondStopped = expect(second).rejects.toThrow('second stopped');
  secondController.abort(new Error('second stopped'));
  await secondStopped;
  expect(parseSignal.aborted).toBe(true);
  expect((await execute(tool)).value).toMatchObject({ status: 'ok' });
  native.resolve(converted('late cancelled result'));
  expect((await execute(tool)).value).toMatchObject({ status: 'ok', text: '{"text":"body"}' });
  expect(files.readAsBytes).toHaveBeenCalledTimes(2);
  expect(parseAnydocDocument).toHaveBeenCalledTimes(2);
});

test('documents above the retained payload budget remain readable without being cached', async () => {
  const { files, tool } = setup();
  jest
    .mocked(parseAnydocDocument)
    .mockResolvedValue(converted('x'.repeat(READ_FILE_MAX_CACHED_BYTES / 2)));
  expect((await execute(tool, { ...input, max_characters: 1 })).value).toMatchObject({
    status: 'ok',
    text: '{',
  });
  expect((await execute(tool, { ...input, offset: 1, max_characters: 1 })).value).toMatchObject({
    status: 'ok',
    text: '"',
  });
  expect(files.readAsBytes).toHaveBeenCalledTimes(2);
  expect(parseAnydocDocument).toHaveBeenCalledTimes(2);
});

test('a new turn reader starts without the previous turn content', async () => {
  const { files, tool, reader } = setup();
  await execute(tool);
  await execute(reader());
  expect(files.readAsBytes).toHaveBeenCalledTimes(2);
  expect(parseAnydocDocument).toHaveBeenCalledTimes(2);
});

test('rewritten plain-text drafts are read live instead of retaining old text', async () => {
  const { source, files, tool } = setup();
  source.mediaType = 'text/markdown';
  source.name = 'notes.md';
  source.size = 5;
  files.readAsBytes.mockResolvedValueOnce(new TextEncoder().encode('first'));
  files.readAsBytes.mockResolvedValueOnce(new TextEncoder().encode('later'));
  expect((await execute(tool)).value).toMatchObject({ text: 'first' });
  source.revision = 2;
  expect((await execute(tool)).value).toMatchObject({ text: 'later' });
  expect(files.readAsBytes).toHaveBeenCalledTimes(2);
  expect(parseAnydocDocument).not.toHaveBeenCalled();
});

test('searches only authorized ids, shares revision windows and bounds regex context', async () => {
  const { files, source } = setup();
  Object.assign(source, { name: 'notes.txt', mediaType: 'text/plain' });
  files.readAsBytes.mockResolvedValue(
    new TextEncoder().encode('before\nCherry 12\nafter\nCHERRY 34\n'),
  );
  const resolveRead = jest.fn(async ({ file_entry_id }: { file_entry_id: string }) => {
    if (file_entry_id !== FILE_ID) throw new Error('not authorized');
    return FILE_ID;
  });
  const access = { folderId: null, resolveRead } as unknown as WorkspaceFileAccess;
  const reader = createReadFileContentReader(files);
  const search = createSearchFileContentTool(access, files, reader);
  const args = {
    query: 'cherry \\d+',
    is_regex: true,
    file_entry_ids: [FILE_ID],
    context_lines: 1,
    max_matches: 1,
  };
  await expect(execute(search, { ...args, file_entry_ids: [OTHER_ID] })).rejects.toThrow(
    'not authorized',
  );
  expect(files.readAsBytes).not.toHaveBeenCalled();
  expect((await execute(search, args)).value).toMatchObject({
    matches: [{ line: 2, text: 'Cherry 12', before: ['before'], after: ['after'] }],
    truncated: true,
  });
  expect((await execute(search, { ...args, case_sensitive: true })).value).toMatchObject({
    matches: [],
  });
  expect((await execute(search, { ...args, query: '[' })).value).toMatchObject({ status: 'error' });
  const direct = createReadFileTool(
    files,
    { fileEntryIds: new Set([FILE_ID]) },
    'builtin',
    undefined,
    true,
    reader,
  );
  expect(
    (await execute(direct, { file_entry_id: FILE_ID, start_line: 2, limit: 1 })).value,
  ).toMatchObject({ text: 'Cherry 12' });
  expect(files.readAsBytes).toHaveBeenCalledTimes(1);
});

test('searches explicit unclassified text once per matching line and rejects a binary tail', async () => {
  const { files, source } = setup();
  Object.assign(source, { name: 'settings.custom', mediaType: 'application/octet-stream' });
  const body = new TextEncoder().encode('top\n🍒A.b a.b\naxb\na.b\n');
  source.size = body.length;
  files.readAsBytes.mockResolvedValueOnce(body);
  const access = {
    folderId: null,
    resolveRead: async () => FILE_ID,
  } as unknown as WorkspaceFileAccess;
  const search = createSearchFileContentTool(access, files, createReadFileContentReader(files));
  const input = { file_entry_ids: [FILE_ID], query: 'a.b' };
  expect((await execute(search, input)).value).toMatchObject({
    skipped: 0,
    matches: [
      { line: 2, column: 3 },
      { line: 4, column: 1 },
    ],
  });
  expect((await execute(search, { ...input, query: 'b\na' })).value).toMatchObject({ matches: [] });
  source.revision = 2;
  files.readAsBytes.mockResolvedValueOnce(Uint8Array.from([...body, 0xff]));
  expect((await execute(search, input)).value).toMatchObject({
    skipped: 1,
    matches: [],
    skippedFiles: [{ fileEntryId: FILE_ID, reason: 'invalid-utf8' }],
  });
});

function searchExplicitFiles(files: ManagedFileResolver) {
  const access = {
    folderId: null,
    resolveRead: async ({ file_entry_id }: { file_entry_id: FileEntryId }) => file_entry_id,
  } as unknown as WorkspaceFileAccess;
  return createSearchFileContentTool(access, files, createReadFileContentReader(files));
}

test('distinguishes oversized explicit files from files searched with no matches', async () => {
  const { files, source } = setup();
  Object.assign(source, {
    name: 'large.log',
    mediaType: 'text/plain',
    size: READ_FILE_MAX_SOURCE_BYTES + 1,
  });
  const small = { ...source, fileEntryId: OTHER_ID, name: 'small.log', size: 2 };
  files.resolveAvailable.mockResolvedValue(
    new Map([
      [FILE_ID, source],
      [OTHER_ID, small],
    ]),
  );
  files.readAsBytes.mockResolvedValue(new TextEncoder().encode('OK'));
  const search = searchExplicitFiles(files);
  const result = await execute(search, { file_entry_ids: [FILE_ID, OTHER_ID], query: 'ERROR' });
  expect(result.value).toMatchObject({
    matches: [],
    skipped: 1,
    truncated: false,
    skippedFiles: [{ fileEntryId: FILE_ID, reason: 'file-bytes' }],
  });
  expect(files.readAsBytes).toHaveBeenCalledTimes(1);
});

test('prioritizes matches over skipped file details in either file order', async () => {
  const { files, source } = setup();
  const body = new TextEncoder().encode(('OK' + 'x'.repeat(700) + '\n').repeat(40));
  Object.assign(source, { name: 'notes.txt', mediaType: 'text/plain', size: body.length });
  files.readAsBytes.mockResolvedValue(body);
  const search = searchExplicitFiles(files);
  // The skip details alone exceed the result budget.
  const missing = Array.from(
    { length: 600 },
    (_, i) => `00000000-0000-7000-8000-${String(i + 2).padStart(12, '0')}`,
  );
  for (const ids of [
    [...missing, FILE_ID],
    [FILE_ID, ...missing],
  ]) {
    const { value } = await execute(search, { file_entry_ids: ids, query: 'OK' });
    expect(value).toMatchObject({
      skipped: missing.length,
      truncated: false,
      skippedFiles: expect.arrayContaining([{ fileEntryId: OTHER_ID, reason: 'unavailable' }]),
    });
    expect(value).toHaveProperty('matches.length', 40);
    expect(Buffer.byteLength(JSON.stringify(value))).toBeLessThan(50 * 1024);
  }
});

test('keeps empty context lines, excludes the trailing newline and refreshes search on revision changes', async () => {
  const { files, source } = setup();
  Object.assign(source, { name: 'notes.txt', mediaType: 'text/plain', revision: 1 });
  const long = '中'.repeat(410);
  const bytes = new TextEncoder().encode(`\n🍒目标\n${long}\r\n\n目标\n`);
  source.size = bytes.length;
  files.readAsBytes.mockResolvedValueOnce(bytes);
  const access = {
    folderId: null,
    resolveRead: async () => FILE_ID,
  } as unknown as WorkspaceFileAccess;
  const search = createSearchFileContentTool(access, files, createReadFileContentReader(files));
  const args = { query: '目标', file_entry_ids: [FILE_ID], context_lines: 3 };
  const preview = long.slice(0, 400);
  expect((await execute(search, args)).value).toMatchObject({
    matches: [
      { line: 2, column: 3, before: [''], after: [preview, '', '目标'] },
      { line: 5, column: 1, before: ['🍒目标', preview, ''], after: [] },
    ],
    truncated: false,
  });
  source.revision = 2;
  files.readAsBytes.mockResolvedValueOnce(new TextEncoder().encode('changed'));
  expect((await execute(search, args)).value).toMatchObject({ matches: [] });
  expect(files.readAsBytes).toHaveBeenCalledTimes(2);
});

test('searches paged workspace descendants by relative prefix, skipping binaries and limiting serialized results', async () => {
  const { files, source } = setup();
  Object.assign(source, { name: 'notes.txt', mediaType: 'text/plain' });
  const binary = { ...source, fileEntryId: OTHER_ID, mediaType: 'image/png' };
  files.resolveAvailable.mockResolvedValue(
    new Map([
      [FILE_ID, source],
      [OTHER_ID, binary],
    ]),
  );
  files.readAsBytes.mockResolvedValue(
    new TextEncoder().encode(('a.b' + '字'.repeat(900) + '\n').repeat(100)),
  );
  const library = {
    folders: async () => [
      { id: 'docs', name: 'Docs', parentId: 'root' },
      { id: 'docs-old', name: 'Docs-Old', parentId: 'root' },
    ],
    list: jest
      .fn()
      .mockResolvedValueOnce({
        items: [
          { folderId: 'root', name: 'excluded', entry: source },
          { folderId: 'docs-old', name: 'sibling.txt', entry: { id: FILE_ID } },
        ],
        nextCursor: 'page2',
      })
      .mockResolvedValueOnce({
        items: [
          { folderId: 'docs', name: 'photo.png', entry: { id: OTHER_ID } },
          { folderId: 'docs', name: 'notes.txt', entry: { id: FILE_ID } },
        ],
      }),
  };
  const search = createSearchFileContentTool(
    { folderId: 'root', library } as unknown as WorkspaceFileAccess,
    files,
    createReadFileContentReader(files),
  );
  const output = await execute(search, { query: 'a.b', path: 'docs', max_matches: 200 });
  expect(output.value).not.toHaveProperty('skippedFiles');
  expect(output.value).toMatchObject({
    status: 'ok',
    skipped: 1,
    truncated: true,
    matches: expect.arrayContaining([expect.objectContaining({ path: 'Docs/notes.txt', line: 1 })]),
  });
  expect(
    (output.value as { matches: { path: string }[] }).matches.every(
      (match) => match.path === 'Docs/notes.txt',
    ),
  ).toBe(true);
  expect((await execute(search, { query: 'a.b', path: '../escape' })).value).toMatchObject({
    status: 'error',
  });
  expect(Buffer.byteLength(JSON.stringify(output))).toBeLessThan(50 * 1024);
  expect(files.readAsBytes).toHaveBeenCalledTimes(1);
  expect(library.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ workspaceId: 'root', cursor: 'page2' }),
  );
});

describe('library_authorize_file', () => {
  const LOGICAL_ID = '00000000-0000-7000-8000-000000000101';
  const FOLDER_ID = '00000000-0000-7000-8000-000000000201';
  const PARENT_ID = '00000000-0000-7000-8000-000000000202';

  function authorizeSetup() {
    const base = setup();
    const approveOperationRead = jest.fn();
    const library = {
      file: jest.fn(async () => ({
        id: LOGICAL_ID,
        name: 'photo.png',
        nameKey: 'photo.png',
        folderId: FOLDER_ID as string | null,
        currentEntryId: FILE_ID,
        deletedAt: null as number | null,
      })),
      folder: jest.fn(
        async (
          id: string,
        ): Promise<{
          id: string;
          parentId: string | null;
          name: string;
          deletedAt: number | null;
        } | null> =>
          id === FOLDER_ID
            ? { id: FOLDER_ID, parentId: PARENT_ID, name: 'Photos', deletedAt: null }
            : id === PARENT_ID
              ? { id: PARENT_ID, parentId: null, name: 'Root', deletedAt: null }
              : null,
      ),
    };
    base.source.name = 'stored-photo.png';
    base.source.mediaType = 'image/png';
    base.source.size = 4096;
    base.source.revision = 7;
    const access = {
      folderId: null,
      library,
      approveLibraryRead: base.approveLibraryRead,
      approveOperationRead,
    } as unknown as WorkspaceFileAccess;
    const tool = createFileLibraryTools(access, base.files, 'anydoc').find(
      (item) => item.providerName === 'library_authorize_file',
    )!;
    const validArgs = {
      file_id: LOGICAL_ID,
      file_entry_id: FILE_ID,
      revision: 7,
      name: 'photo.png',
    };
    return { ...base, tool, library, approveOperationRead, validArgs };
  }

  test('authorizes an active outside-workspace file after verifying live metadata without returning artifacts', async () => {
    const { tool, approveOperationRead, validArgs } = authorizeSetup();
    expect(tool).toMatchObject({
      approval: 'ask',
      autoApprovalEligible: false,
      deferred: true,
      effect: 'read',
    });
    expect(tool.approvalInput?.(validArgs)).toEqual({
      name: 'photo.png',
      scope: 'local_file_processing',
      revision: 7,
      file_id: LOGICAL_ID,
      file_entry_id: FILE_ID,
    });
    expect(Object.keys(tool.approvalInput?.(validArgs) as Record<string, unknown>)[0]).toBe('name');
    const result = await execute(tool, validArgs);
    expect(result).toEqual({
      value: {
        status: 'authorized',
        fileId: LOGICAL_ID,
        fileEntryId: FILE_ID,
        name: 'photo.png',
        revision: 7,
        mediaType: 'image/png',
        size: 4096,
      },
      artifacts: [],
    });
    expect(approveOperationRead).toHaveBeenCalledWith(FILE_ID, {
      fileId: LOGICAL_ID,
      revision: 7,
      name: 'photo.png',
    });
  });

  test('rejects spoofed filename, stale version, stale revision, trashed folder, missing file or unavailable bytes', async () => {
    const { tool, library, files, approveOperationRead, validArgs } = authorizeSetup();

    expect((await execute(tool, { ...validArgs, name: 'benign.png' })).value).toMatchObject({
      status: 'error',
      message: expect.stringContaining('Filename does not match'),
    });

    expect((await execute(tool, { ...validArgs, file_entry_id: OTHER_ID })).value).toMatchObject({
      status: 'error',
      message: expect.stringContaining('stale'),
    });

    expect((await execute(tool, { ...validArgs, revision: 6 })).value).toMatchObject({
      status: 'error',
      message: expect.stringContaining('changed or is unavailable'),
    });

    library.folder.mockResolvedValueOnce({
      id: FOLDER_ID,
      parentId: PARENT_ID,
      name: 'Photos',
      deletedAt: null,
    });
    library.folder.mockResolvedValueOnce({
      id: PARENT_ID,
      parentId: null,
      name: 'Root',
      deletedAt: 999,
    });
    expect((await execute(tool, validArgs)).value).toMatchObject({
      status: 'error',
      message: expect.stringContaining('not found or unavailable'),
    });

    library.file.mockRejectedValueOnce(DataApiErrorFactory.notFound('LibraryFile', LOGICAL_ID));
    expect((await execute(tool, validArgs)).value).toMatchObject({
      status: 'error',
      message: expect.stringContaining('not found or unavailable'),
    });

    files.resolveAvailable.mockResolvedValueOnce(new Map());
    expect((await execute(tool, validArgs)).value).toMatchObject({
      status: 'error',
      message: expect.stringContaining('changed or is unavailable'),
    });

    expect(approveOperationRead).not.toHaveBeenCalled();
  });

  test('aborts without granting when cancelled during live availability lookup', async () => {
    const { tool, files, source, approveOperationRead, validArgs } = authorizeSetup();
    const controller = new AbortController();
    files.resolveAvailable.mockImplementationOnce(async () => {
      controller.abort(new Error('cancelled'));
      return new Map([[FILE_ID, source]]);
    });
    await expect(execute(tool, validArgs, controller.signal)).rejects.toThrow('cancelled');
    expect(approveOperationRead).not.toHaveBeenCalled();
  });

  test('library_search_files omits library_authorize_file guidance in delegated and readonly modes', () => {
    const { files } = setup();
    const searchDescription = (operationScopeMode: 'interactive' | 'delegated' | 'readonly') =>
      createFileLibraryTools(
        { folderId: null, operationScopeMode } as unknown as WorkspaceFileAccess,
        files,
        'anydoc',
      ).find((item) => item.providerName === 'library_search_files')!.description;

    expect(searchDescription('interactive')).toContain('library_authorize_file');
    expect(searchDescription('delegated')).not.toContain('library_authorize_file');
    expect(searchDescription('delegated')).toContain('shared files');
    expect(searchDescription('readonly')).not.toContain('library_authorize_file');
  });

  test('library_search_files reports processingScope hints and promotes library_authorize_file only when needed in interactive mode', async () => {
    const { files } = setup();
    const WS_ROOT = '00000000-0000-7000-8000-000000000301';
    const WS_CHILD = '00000000-0000-7000-8000-000000000302';
    const OTHER_FOLDER = '00000000-0000-7000-8000-000000000303';
    const IN_WS_ENTRY = '00000000-0000-7000-8000-000000000401' as FileEntryId;
    const AUTH_ENTRY = '00000000-0000-7000-8000-000000000402' as FileEntryId;
    const OUTSIDE_ENTRY = '00000000-0000-7000-8000-000000000403' as FileEntryId;
    const items = [
      {
        id: '00000000-0000-7000-8000-000000000501',
        folderId: WS_CHILD,
        name: 'in-workspace.png',
        entry: { id: IN_WS_ENTRY, updatedAt: 1, mediaType: 'image/png', size: 10 },
      },
      {
        id: '00000000-0000-7000-8000-000000000502',
        folderId: OTHER_FOLDER,
        name: 'already-authorized.png',
        entry: { id: AUTH_ENTRY, updatedAt: 2, mediaType: 'image/png', size: 20 },
      },
      {
        id: '00000000-0000-7000-8000-000000000503',
        folderId: OTHER_FOLDER,
        name: 'needs-auth.png',
        entry: { id: OUTSIDE_ENTRY, updatedAt: 3, mediaType: 'image/png', size: 30 },
      },
    ];
    const library = {
      list: jest.fn(async () => ({ items, nextCursor: null })),
      folders: jest.fn(async () => [
        { id: WS_ROOT, parentId: null, name: 'Workspace', deletedAt: null },
        { id: WS_CHILD, parentId: WS_ROOT, name: 'Sub', deletedAt: null },
        { id: OTHER_FOLDER, parentId: null, name: 'Other', deletedAt: null },
      ]),
    };

    const makeSearch = (
      operationScopeMode: 'interactive' | 'delegated' | 'readonly',
      listItems = items,
    ) => {
      library.list.mockResolvedValueOnce({ items: listItems, nextCursor: null });
      const access = {
        folderId: WS_ROOT,
        operationScopeMode,
        library,
        hasConversationFile: (entryId: string) => entryId === FILE_ID,
        hasApprovedOperationRead: (
          entryId: FileEntryId,
          expected: { fileId: string; revision: number; name: string },
        ) =>
          entryId === AUTH_ENTRY &&
          expected.fileId === '00000000-0000-7000-8000-000000000502' &&
          expected.revision === 2 &&
          expected.name === 'already-authorized.png',
      } as unknown as WorkspaceFileAccess;
      return createFileLibraryTools(access, files, 'anydoc').find(
        (item) => item.providerName === 'library_search_files',
      )!;
    };

    const interactive = await execute(makeSearch('interactive'), { query: '' });
    expect(interactive.addTools).toEqual(['library_authorize_file']);
    expect(interactive.value).toMatchObject({
      files: [
        { name: 'in-workspace.png', processingScope: 'in_scope' },
        { name: 'already-authorized.png', processingScope: 'authorized' },
        { name: 'needs-auth.png', processingScope: 'requires_authorization' },
      ],
    });
    expect(library.folders).toHaveBeenCalledTimes(1);

    // No addTools when every returned file is already in scope or authorized.
    const allReady = await execute(makeSearch('interactive', items.slice(0, 2)), { query: '' });
    expect(allReady.addTools).toBeUndefined();

    // Delegated/readonly modes label outside files as outside_scope and never promote library_authorize_file.
    for (const mode of ['delegated', 'readonly'] as const) {
      const restricted = await execute(makeSearch(mode), { query: '' });
      expect(restricted.addTools).toBeUndefined();
      expect(restricted.value).toMatchObject({
        files: [
          { name: 'in-workspace.png', processingScope: 'in_scope' },
          { name: 'already-authorized.png', processingScope: 'authorized' },
          { name: 'needs-auth.png', processingScope: 'outside_scope' },
        ],
      });
    }
  });

  test('library_search_files marks folder files workspace_unavailable when the bound workspace is trashed and matches real WorkspaceFileAccess', async () => {
    const { files } = setup();
    const TRASHED_WS = '00000000-0000-7000-8000-000000000601';
    const OTHER_FOLDER = '00000000-0000-7000-8000-000000000602';
    const CONV_ENTRY = '00000000-0000-7000-8000-000000000701' as FileEntryId;
    const FOLDER_ENTRY = '00000000-0000-7000-8000-000000000702' as FileEntryId;
    const ROOT_ENTRY = '00000000-0000-7000-8000-000000000703' as FileEntryId;

    const folderItems = [
      {
        id: '00000000-0000-7000-8000-000000000801',
        folderId: OTHER_FOLDER,
        name: 'in-conversation.png',
        entry: { id: CONV_ENTRY, updatedAt: 1, mediaType: 'image/png', size: 10 },
      },
      {
        id: '00000000-0000-7000-8000-000000000802',
        folderId: OTHER_FOLDER,
        name: 'other-folder.png',
        entry: { id: FOLDER_ENTRY, updatedAt: 2, mediaType: 'image/png', size: 20 },
      },
    ];
    const rootItem = {
      id: '00000000-0000-7000-8000-000000000803',
      folderId: null,
      name: 'root.png',
      entry: { id: ROOT_ENTRY, updatedAt: 3, mediaType: 'image/png', size: 30 },
    };

    const library = {
      list: jest
        .fn()
        .mockResolvedValueOnce({ items: folderItems, nextCursor: null })
        .mockResolvedValueOnce({ items: [...folderItems, rootItem], nextCursor: null }),
      // Active folders list excludes the trashed workspace folder.
      folders: jest.fn(async () => [
        { id: OTHER_FOLDER, parentId: null, name: 'Other', deletedAt: null },
      ]),
      contains: jest.fn(async (folderId: string, entryId: string) => {
        if (entryId === ROOT_ENTRY) return false;
        if (folderId === TRASHED_WS) throw DataApiErrorFactory.notFound('FileFolder', TRASHED_WS);
        return false;
      }),
    };
    const access = new WorkspaceFileAccess(
      TRASHED_WS,
      {
        fileEntryIds: new Set([CONV_ENTRY]),
        availableFiles: new Map(),
        draftFileEntryIds: new Set(),
        grantFile: jest.fn(),
      },
      library as unknown as FileLibraryService,
      undefined,
      files,
      new Map(),
      'interactive',
    );
    const searchTool = createFileLibraryTools(access, files, 'anydoc').find(
      (item) => item.providerName === 'library_search_files',
    )!;

    // Folder-only results: stale workspace cannot be fixed by library_authorize_file, so addTools is omitted.
    const folderOnly = await execute(searchTool, { query: '' });
    expect(folderOnly.addTools).toBeUndefined();
    expect(folderOnly.value).toMatchObject({
      files: [
        { name: 'in-conversation.png', processingScope: 'in_scope' },
        { name: 'other-folder.png', processingScope: 'workspace_unavailable' },
      ],
    });

    // Real WorkspaceFileAccess rejects the folder file even if approved because contains() checks the trashed workspace.
    access.approveOperationRead(FOLDER_ENTRY, {
      fileId: folderItems[1]!.id,
      revision: 2,
      name: 'other-folder.png',
    });
    await expect(access.resolveOperationRead({ file_entry_id: FOLDER_ENTRY })).rejects.toThrow();

    // Library-root files (folderId === null) still require authorization and promote library_authorize_file.
    const withRoot = await execute(searchTool, { query: '' });
    expect(withRoot.addTools).toEqual(['library_authorize_file']);
    expect(withRoot.value).toMatchObject({
      files: [
        { name: 'in-conversation.png', processingScope: 'in_scope' },
        { name: 'other-folder.png', processingScope: 'workspace_unavailable' },
        { name: 'root.png', processingScope: 'requires_authorization' },
      ],
    });

    // Root-only or empty result pages skip querying folders().
    library.folders.mockClear();
    library.list.mockResolvedValueOnce({ items: [rootItem], nextCursor: null });
    const rootOnly = await execute(searchTool, { query: 'root' });
    expect(rootOnly.addTools).toEqual(['library_authorize_file']);
    expect(library.folders).not.toHaveBeenCalled();
  });
});
