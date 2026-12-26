import type { FileLibraryService } from '@/backend/data/services/fileLibrary';
import { inspectImageFile, renderMedia } from '@/backend/services/file/media';
import { inspectPdfFile, writePdfJob } from '@/backend/services/file/pdf';
import { FileEntrySchema, type FileEntryId } from '@/shared/data/types/file';

import type { TurnToolResources } from '../../resources/managedFileResolver';
import type { RuntimeJsonValue } from '../../runtime';
import { createDataTools } from '../file/data';
import { managedFiles } from '../file/managedFiles';
import { createMediaTools } from '../file/media';
import { createPdfTools } from '../file/pdf';
import { createFileRangeTools } from '../file/ranges';
import { createVersionTools } from '../file/versions';
import { WorkspaceFileAccess } from '../workspaceFileAccess';

jest.mock('../file/managedFiles', () => ({
  managedFiles: {
    resolveAvailable: jest.fn(),
    size: () => 100,
    localUri: jest.fn(() => 'file:///source'),
    createFileEntry: jest.fn(),
    temporaryUri: () => 'file:///temporary',
    discard: jest.fn(),
  },
}));
jest.mock('@/backend/services/file/media', () => ({
  canRenderMedia: true,
  canDecodeMedia: () => true,
  inspectImageFile: jest.fn(),
  renderMedia: jest.fn(),
}));
jest.mock('@/backend/services/file/pdf', () => ({
  canProcessPdf: true,
  inspectPdfFile: jest.fn(),
  writePdfJob: jest.fn(),
}));

const id = '00000000-0000-7000-8000-000000000001';
const file = { file_entry_id: id };
const pair = { left: id, right: id };
const image = { file_entry_ids: [id], filename: 'photo.png', format: 'png' };
const access = { folderId: null, resolveRead: jest.fn(async () => id) };
const tools = [
  createFileRangeTools,
  createDataTools,
  createVersionTools,
  createPdfTools,
  createMediaTools,
].flatMap((factory) => factory(access));
function run(name: string, input: RuntimeJsonValue, signal = new AbortController().signal) {
  const tool = tools.find((item) => item.providerName === name)!;
  return tool.execute({
    input,
    signal,
    toolCallId: name,
    turnId: 'turn',
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

test.each<[string, RuntimeJsonValue]>([
  ['read_archive', file],
  ['extract_archive', { ...file, path: 'info.txt' }],
  ['scan_text', file],
  ['query_data', { ...file, format: 'csv' }],
  ['diff_files', pair],
  ['compare_documents', pair],
  ['compare_workbooks', { ...pair, key: 'order' }],
  ['file_history', file],
  ['restore_version', { ...file, revision: 2, version_id: '00000000-0000-7000-8000-000000000002' }],
  ['read_pdf_page', { ...file, page: 1 }],
  ['process_pdf', { sources: [file], operation: 'compose', filename: 'out.pdf' }],
  ['process_image', image],
  ['process_media', { clips: [file], filename: 'audio.wav' }],
])(
  '%s checks a referenced ID before opening a file and never exposes a private path',
  async (name, input) => {
    access.resolveRead.mockRejectedValue(new Error('Outside workspace at file:///private'));
    const result = await run(name, input);
    expect(access.resolveRead).toHaveBeenCalledWith(file);
    expect(managedFiles.resolveAvailable).not.toHaveBeenCalled();
    expect(result).toMatchObject({ value: { status: 'error' }, artifacts: [] });
    expect(JSON.stringify(result)).not.toContain('file:///private');
  },
);

test('a source change during rendering discards the output before it is registered with the library', async () => {
  access.resolveRead.mockResolvedValue(id);
  for (const revision of [1, 2]) {
    jest.mocked(managedFiles.resolveAvailable).mockResolvedValueOnce(
      new Map([
        [
          id,
          {
            fileEntryId: id,
            name: 'source.jpg',
            mediaType: 'image/jpeg',
            size: 100,
            revision,
          },
        ],
      ]),
    );
  }
  await expect(run('process_image', image)).resolves.toMatchObject({
    value: { status: 'error', message: expect.stringContaining('changed') },
    artifacts: [],
  });
  expect(managedFiles.discard).toHaveBeenCalledWith('file:///temporary');
  expect(managedFiles.createFileEntry).not.toHaveBeenCalled();
});

test('reuses the schema without retaining another turn’s read access', async () => {
  const other = { folderId: null, resolveRead: jest.fn().mockRejectedValue(new Error('denied')) };
  const scan = createFileRangeTools(other).find((tool) => tool.providerName === 'scan_text')!;
  expect(scan.inputSchema).toBe(
    tools.find((tool) => tool.providerName === 'scan_text')!.inputSchema,
  );
  await scan.execute({
    input: file,
    signal: new AbortController().signal,
    toolCallId: 'scan',
    turnId: 'other',
  });
  expect(other.resolveRead).toHaveBeenCalledWith(file);
  expect(access.resolveRead).not.toHaveBeenCalled();
});

test('history and directory reads can start during a scan, while previews and searches queue and cancel', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const denied = new Error('denied');
  access.resolveRead
    .mockImplementationOnce(async () => {
      await gate;
      throw denied;
    })
    .mockRejectedValue(denied);
  const scan = run('scan_text', file);
  const controller = new AbortController();
  const preview = run('read_archive', { ...file, path: 'notes.txt' }, controller.signal);
  const search = run('read_archive', { ...file, query: 'error' }, controller.signal);
  const history = run('file_history', file);
  const listing = run('read_archive', { ...file, prefix: 'logs/' });
  try {
    await Promise.all([history, listing]);
    expect(access.resolveRead).toHaveBeenCalledTimes(3);
    controller.abort();
    await expect(preview).rejects.toBe(controller.signal.reason);
    await expect(search).rejects.toBe(controller.signal.reason);
  } finally {
    release();
    await scan;
  }
  await run('read_archive', { ...file, query: 'error' });
  expect(access.resolveRead).toHaveBeenCalledTimes(4);
});

describe('real WorkspaceFileAccess scope boundaries', () => {
  const versionId = '00000000-0000-7000-8000-000000000002';

  function realAccessSetup(
    operationScopeMode: 'interactive' | 'delegated' | 'readonly' = 'interactive',
  ) {
    const resources: TurnToolResources = {
      availableFiles: new Map(),
      fileEntryIds: new Set(),
      draftFileEntryIds: new Set(),
      grantFile: jest.fn(),
    };
    const library = {
      contains: jest.fn(async () => false),
      folder: jest.fn(async () => null),
      fileForEntry: jest.fn(async () => ({
        id,
        name: 'photo.png',
        nameKey: 'photo.png',
        folderId: null,
        currentEntryId: id,
        deletedAt: null,
      })),
    };
    const resolver = {
      resolveAvailable: jest.fn(
        async () =>
          new Map([
            [
              id,
              {
                fileEntryId: id as FileEntryId,
                name: 'photo.png',
                mediaType: 'image/png',
                size: 100,
                revision: 1,
              },
            ],
          ]),
      ),
      readAsBytes: jest.fn(async () => new Uint8Array(0)),
    };
    const realAccess = new WorkspaceFileAccess(
      null,
      resources,
      library as unknown as FileLibraryService,
      undefined,
      resolver,
      undefined,
      operationScopeMode,
    );
    const realTools = [
      createFileRangeTools,
      createDataTools,
      createVersionTools,
      createPdfTools,
      createMediaTools,
    ].flatMap((factory) => factory(realAccess));
    const runReal = (name: string, input: RuntimeJsonValue) =>
      realTools
        .find((item) => item.providerName === name)!
        .execute({
          input,
          signal: new AbortController().signal,
          toolCallId: name,
          turnId: 'turn',
        });
    return { realAccess, runReal };
  }

  test.each<[string, RuntimeJsonValue]>([
    ['read_archive', file],
    ['extract_archive', { ...file, path: 'info.txt' }],
    ['scan_text', file],
    ['query_data', { ...file, format: 'csv' }],
    ['diff_files', pair],
    ['compare_documents', pair],
    ['compare_workbooks', { ...pair, key: 'order' }],
    ['read_pdf_page', { ...file, page: 1 }],
    ['process_pdf', { sources: [file], operation: 'compose', filename: 'out.pdf' }],
    ['process_image', image],
    ['process_media', { clips: [file], filename: 'audio.wav' }],
  ])(
    '%s returns non-retryable file_not_in_scope guidance for an outside library file',
    async (name, input) => {
      const { realAccess, runReal } = realAccessSetup();
      // library_read_file alone does not grant processing access.
      realAccess.approveLibraryRead(id as FileEntryId);
      const result = await runReal(name, input);
      expect(result).toEqual({
        value: {
          status: 'error',
          code: 'file_not_in_scope',
          retryable: false,
          message: expect.stringContaining('library_authorize_file'),
        },
        artifacts: [],
      });
      expect(managedFiles.resolveAvailable).not.toHaveBeenCalled();
    },
  );

  test('approveOperationRead unlocks local processing tools while file_history and restore_version stay strictly scoped', async () => {
    const { realAccess, runReal } = realAccessSetup();
    const created = FileEntrySchema.parse({
      id: versionId,
      filename: 'photo.png',
      mediaType: 'image/png',
      size: 100,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 1,
    });
    jest.mocked(managedFiles.resolveAvailable).mockResolvedValue(
      new Map([
        [
          id,
          {
            fileEntryId: id as FileEntryId,
            name: 'photo.png',
            mediaType: 'image/png',
            size: 100,
            revision: 1,
          },
        ],
      ]),
    );
    jest.mocked(managedFiles.createFileEntry).mockResolvedValue(created);

    realAccess.approveOperationRead(id as FileEntryId, {
      fileId: id,
      revision: 1,
      name: 'photo.png',
    });

    const processed = await runReal('process_image', image);
    expect(processed).toMatchObject({
      value: { status: 'created', fileEntryId: versionId, filename: 'photo.png' },
      artifacts: [expect.objectContaining({ kind: 'created' })],
    });

    for (const [name, input] of [
      ['file_history', file],
      ['restore_version', { ...file, revision: 1, version_id: versionId }],
    ] as const) {
      const blocked = await runReal(name, input);
      expect(blocked).toEqual({
        value: {
          status: 'error',
          code: 'file_not_in_scope',
          retryable: false,
          message: expect.not.stringContaining('library_authorize_file'),
        },
        artifacts: [],
      });
    }
  });

  test('revokes an operation grant before reading bytes if localSource sees a revision drift or missing blob', async () => {
    const { realAccess, runReal } = realAccessSetup();
    realAccess.approveOperationRead(id as FileEntryId, {
      fileId: id,
      revision: 1,
      name: 'photo.png',
    });
    // TOCTOU: resolveOperationRead saw revision 1, then managedFiles sees revision 2.
    jest.mocked(managedFiles.resolveAvailable).mockResolvedValueOnce(
      new Map([
        [
          id,
          {
            fileEntryId: id as FileEntryId,
            name: 'photo.png',
            mediaType: 'image/png',
            size: 100,
            revision: 2,
          },
        ],
      ]),
    );
    const drifted = await runReal('process_image', image);
    expect(drifted).toEqual({
      value: {
        status: 'error',
        message: expect.stringContaining('Authorize the current version again'),
      },
      artifacts: [],
    });
    expect(renderMedia).not.toHaveBeenCalled();

    // Grant was revoked, so a follow-up call fails with file_not_in_scope.
    const afterRevoke = await runReal('process_image', image);
    expect(afterRevoke).toMatchObject({
      value: { status: 'error', code: 'file_not_in_scope', retryable: false },
    });

    // Missing blob during localSource also revokes the grant.
    realAccess.approveOperationRead(id as FileEntryId, {
      fileId: id,
      revision: 1,
      name: 'photo.png',
    });
    jest.mocked(managedFiles.resolveAvailable).mockResolvedValueOnce(new Map());
    await expect(runReal('process_image', image)).resolves.toMatchObject({
      value: {
        status: 'error',
        message: expect.stringContaining('Authorize the current version again'),
      },
    });
    await expect(runReal('process_image', image)).resolves.toMatchObject({
      value: { status: 'error', code: 'file_not_in_scope', retryable: false },
    });
  });

  test('delegated and readonly scope errors never recommend unavailable library_authorize_file', async () => {
    const delegated = realAccessSetup('delegated');
    const delegatedResult = await delegated.runReal('query_data', { ...file, format: 'csv' });
    expect(delegatedResult).toEqual({
      value: {
        status: 'error',
        code: 'file_not_in_scope',
        retryable: false,
        message: expect.stringContaining('parent conversation'),
      },
      artifacts: [],
    });
    expect(JSON.stringify(delegatedResult)).not.toContain('library_authorize_file');

    const readonly = realAccessSetup('readonly');
    const readonlyResult = await readonly.runReal('query_data', { ...file, format: 'csv' });
    expect(readonlyResult).toEqual({
      value: {
        status: 'error',
        code: 'file_not_in_scope',
        retryable: false,
        message: expect.stringContaining('read-only mode'),
      },
      artifacts: [],
    });
    expect(JSON.stringify(readonlyResult)).not.toContain('library_authorize_file');
  });

  test('process_image and process_pdf attach real post-persistence verified metadata from the final URI', async () => {
    access.resolveRead.mockResolvedValue(id);
    jest.mocked(managedFiles.resolveAvailable).mockResolvedValue(
      new Map([
        [
          id,
          {
            fileEntryId: id as FileEntryId,
            name: 'source.png',
            mediaType: 'image/png',
            size: 100,
            revision: 1,
          },
        ],
      ]),
    );
    jest
      .mocked(managedFiles.localUri)
      .mockImplementation((fact) => `file:///managed/${fact.fileEntryId}`);

    const savedJpg = FileEntrySchema.parse({
      id: versionId,
      filename: 'out.jpg',
      mediaType: 'image/jpeg',
      size: 4200,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 2,
    });
    jest.mocked(managedFiles.createFileEntry).mockResolvedValueOnce(savedJpg);
    jest.mocked(inspectImageFile).mockReturnValueOnce({ format: 'jpeg', width: 512, height: 384 });
    const imgResult = await run('process_image', {
      file_entry_ids: [id],
      filename: 'out.jpg',
      format: 'jpg',
      edge: 512,
    });
    expect(inspectImageFile).toHaveBeenCalledWith(`file:///managed/${versionId}`);
    expect(imgResult.value).toEqual({
      status: 'created',
      fileEntryId: versionId,
      filename: 'out.jpg',
      size: 4200,
      verified: { format: 'jpeg', width: 512, height: 384 },
    });

    const savedPdf = FileEntrySchema.parse({
      id: versionId,
      filename: 'out.pdf',
      mediaType: 'application/pdf',
      size: 8100,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 3,
    });
    jest.mocked(managedFiles.createFileEntry).mockResolvedValueOnce(savedPdf);
    jest.mocked(inspectPdfFile).mockResolvedValueOnce({ openable: true, pageCount: 1 });
    const pdfImages = await run('process_pdf', {
      sources: [file],
      operation: 'images',
      filename: 'out.pdf',
    });
    expect(writePdfJob).toHaveBeenCalledTimes(1);
    expect(inspectPdfFile).toHaveBeenCalledWith(
      `file:///managed/${versionId}`,
      expect.any(AbortSignal),
    );
    expect(pdfImages.value).toEqual({
      status: 'created',
      fileEntryId: versionId,
      filename: 'out.pdf',
      size: 8100,
      verified: {
        openable: true,
        pageCount: 1,
        hasTextLayer: false,
        contentKind: 'image_only',
      },
    });

    // compose reports verified pageCount without guessing text-layer absence.
    jest.mocked(managedFiles.createFileEntry).mockResolvedValueOnce(savedPdf);
    jest.mocked(inspectPdfFile).mockResolvedValueOnce({ openable: true, pageCount: 2 });
    const pdfCompose = await run('process_pdf', {
      sources: [file],
      operation: 'compose',
      filename: 'out.pdf',
    });
    expect(pdfCompose.value).toEqual({
      status: 'created',
      fileEntryId: versionId,
      filename: 'out.pdf',
      size: 8100,
      verified: { openable: true, pageCount: 2 },
    });

    // render verifies the persisted PNG output dimensions.
    const savedPng = FileEntrySchema.parse({
      id: versionId,
      filename: 'page1.png',
      mediaType: 'image/png',
      size: 9000,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 4,
    });
    jest.mocked(managedFiles.createFileEntry).mockResolvedValueOnce(savedPng);
    jest.mocked(inspectImageFile).mockReturnValueOnce({ format: 'png', width: 1200, height: 1600 });
    const pdfRender = await run('process_pdf', {
      sources: [{ file_entry_id: id, pages: [1] }],
      operation: 'render',
      filename: 'page1.png',
    });
    expect(pdfRender.value).toEqual({
      status: 'created',
      fileEntryId: versionId,
      filename: 'page1.png',
      size: 9000,
      verified: { format: 'png', width: 1200, height: 1600 },
    });

    // When verification cannot inspect the persisted file, verified is omitted rather than fabricated.
    jest.mocked(managedFiles.createFileEntry).mockResolvedValueOnce(savedPdf);
    jest.mocked(inspectPdfFile).mockResolvedValueOnce(undefined);
    const unverified = await run('process_pdf', {
      sources: [file],
      operation: 'images',
      filename: 'out.pdf',
    });
    expect(unverified.value).toEqual({
      status: 'created',
      fileEntryId: versionId,
      filename: 'out.pdf',
      size: 8100,
    });
  });
});
