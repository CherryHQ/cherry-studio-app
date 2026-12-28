import { createHash } from 'node:crypto';

import { validateToolArguments } from '@earendil-works/pi-ai/utils/validation';
import type { CodemodeJsonSchema } from '@earendil-works/pi-codemode';
import { renderToolSignature } from '@earendil-works/pi-codemode/declarations';

import { fileLibraryService } from '@/backend/data/services/fileLibrary';
import type { JsSandbox } from '@/backend/services/jsSandbox';
import { FileEntryIdSchema, FileEntrySchema, type FileEntry } from '@/shared/data/types/file';

import { runOfficeJob } from '../../../../../services/office/__tests__/_officeJob';
import { managedFileResolver } from '../../../resources/managedFileResolver';
import { createFileLibraryTools } from '../../../tools/file/library';
import { createOfficeTools } from '../../../tools/office';
import type { OfficeFiles } from '../../../tools/office/resources';
import { WorkspaceFileAccess } from '../../../tools/workspaceFileAccess';
import type { RuntimeJsonValue } from '../../types';

function setup() {
  // Managed files and temporary outputs live in one in-memory store keyed by URI.
  const store = new Map<string, Uint8Array>();
  const entries = new Map<string, FileEntry>();
  let temporary = 0;
  const managed = (id: string) => `file:///managed/${id}`;
  function addFile(name: string, mediaType: string, data: Uint8Array): FileEntry {
    const entry = FileEntrySchema.parse({
      id: `00000000-0000-7000-8000-${String(entries.size + 1).padStart(12, '0')}`,
      filename: name,
      mediaType,
      size: data.length,
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 1,
    });
    entries.set(entry.id, entry);
    store.set(managed(entry.id), data);
    return entry;
  }
  const files: OfficeFiles = {
    async resolveAvailable(ids) {
      return new Map(
        ids.map((id) => {
          const entry = entries.get(id)!;
          return [id, { fileEntryId: id, name: entry.filename, ...entry }];
        }),
      );
    },
    localUri: (file) => managed(file.fileEntryId),
    prepareImage: async () => undefined,
    size: (uri) => store.get(uri)?.length,
    hash: async (uri) => createHash('sha256').update(store.get(uri)!).digest('hex'),
    temporaryUri: (extension) => `file:///cache/${++temporary}.${extension}`,
    discard: (uri) => void store.delete(uri),
    async createFileEntry(input) {
      return addFile(input.name, input.mediaType, store.get(input.uri)!);
    },
  };
  // Execute the production job text; native QuickJS limits remain device acceptance concerns.
  const sandbox: JsSandbox = {
    files: true,
    async run({ code, files: io, onSettled }) {
      try {
        const { value, output } = await runOfficeJob(
          code,
          (io?.inputs ?? []).map((uri) => store.get(uri)!),
        );
        if (output && io?.output) store.set(io.output, output);
        return {
          status: 'ok',
          result: JSON.stringify(value),
          logs: '',
          logsTruncated: false,
          durationMs: 1,
        };
      } finally {
        onSettled?.();
      }
    },
  };
  const tools = createOfficeTools(sandbox, files, {
    folderId: null,
    resolveRead: async ({ file_entry_id }) => FileEntryIdSchema.parse(file_entry_id),
  });
  async function execute(name: string, input: RuntimeJsonValue) {
    const tool = tools.find((candidate) => candidate.providerName === name)!;
    const result = await tool.execute({
      input,
      signal: new AbortController().signal,
      turnId: 'turn',
      toolCallId: 'call',
    });
    expect(tool.outputSchema).toBeDefined();
    const value = result.value as Record<string, RuntimeJsonValue>;
    // Use the same JSON Schema validator consumed by Pi, against actual tool results.
    validateToolArguments(
      { name, description: '', parameters: tool.outputSchema as Record<string, unknown> },
      { type: 'toolCall', id: 'result', name, arguments: value },
    );
    return value;
  }
  return { tools, execute, addFile };
}

test.each(['docx', 'xlsx', 'pptx'] as const)(
  '%s image inspection and image-only editing match the Code Mode contracts',
  async (format) => {
    const { execute, addFile } = setup();
    const image = addFile(
      'photo.png',
      'image/png',
      new Uint8Array(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBE8AAAAASUVORK5CYII=',
          'base64',
        ),
      ),
    );
    const picture = { file_entry_id: image.id, width_px: 100, height_px: 60, alt: 'Photo' };
    const formats = {
      docx: {
        create: 'create_document',
        edit: 'edit_document',
        spec: { version: 1, blocks: [{ ...picture, type: 'image' }] },
      },
      xlsx: {
        create: 'create_workbook',
        edit: 'edit_workbook',
        spec: {
          version: 1,
          sheets: [{ name: 'Data', rows: [['Photo']], images: [{ ...picture, cell: 'B2' }] }],
        },
      },
      pptx: {
        create: 'create_presentation',
        edit: 'edit_presentation',
        spec: { version: 1, slides: [{ ...picture, type: 'image', title: 'Photo' }] },
      },
    };
    const fixture = formats[format];
    const created = await execute(fixture.create, {
      filename: `source.${format}`,
      spec: fixture.spec,
    });
    expect(created.status).toBe('created');
    const inspected = await execute('inspect_office_file', {
      file_entry_id: created.fileEntryId,
      kind: 'images',
    });
    expect(inspected).toMatchObject({
      status: 'read',
      kind: 'images',
      total: 1,
      items: [{ replaceable: true }],
    });
    const [item] = inspected.items as Record<string, RuntimeJsonValue>[];
    const edited = await execute(fixture.edit, {
      version: 1,
      file_entry_id: created.fileEntryId,
      filename: `copy.${format}`,
      source_sha256: inspected.source_sha256,
      ...(format === 'xlsx' ? { sheet: 'Data' } : {}),
      images: [{ anchor: item.anchor, file_entry_id: image.id }],
    });
    expect(edited).toMatchObject({ status: 'created', source_file_entry_id: created.fileEntryId });
    expect(edited.fileEntryId).not.toBe(created.fileEntryId);
    expect(edited.warnings).toBeUndefined();
    expect(
      await execute('inspect_office_file', { file_entry_id: edited.fileEntryId, kind: 'images' }),
    ).toMatchObject({
      status: 'read',
      kind: 'images',
      total: 1,
      items: [{ anchor: item.anchor, replaceable: true }],
    });
  },
);

test.each([
  {
    format: 'docx',
    create: 'create_document',
    edit: 'edit_document',
    spec: { version: 1, blocks: [{ type: 'paragraph', text: 'Hello' }] },
  },
  {
    format: 'xlsx',
    create: 'create_workbook',
    edit: 'edit_workbook',
    spec: { version: 1, sheets: [{ name: 'Data', rows: [['Hello', 1, true, null]] }] },
  },
  {
    format: 'pptx',
    create: 'create_presentation',
    edit: 'edit_presentation',
    spec: { version: 1, slides: [{ type: 'title', title: 'Hello', subtitle: 'World' }] },
  },
])(
  '$format outputs match the declared create/inspect/read/edit/error contracts',
  async (fixture) => {
    const { execute } = setup();
    const created = await execute(fixture.create, {
      filename: `source.${fixture.format}`,
      spec: fixture.spec as unknown as RuntimeJsonValue,
    });
    expect(created.status).toBe('created');
    const source = { file_entry_id: created.fileEntryId };
    const inspected = await execute('inspect_office_file', source);
    expect(inspected.status).toBe('read');
    const items = inspected.items as Record<string, RuntimeJsonValue>[];
    const shapes = items[0].shapes as Record<string, RuntimeJsonValue>[] | undefined;
    const anchor: RuntimeJsonValue =
      fixture.format === 'docx'
        ? { ...(items[0].anchor as object), charRange: [0, 5] }
        : fixture.format === 'xlsx'
          ? { format: 'xlsx', sheet: 'Data', range: 'A1:D1' }
          : { format: 'pptx', slide: 1, nodeId: shapes![0].nodeId, paragraph: 0 };
    const content = await execute('read_office_content', { ...source, anchor });
    expect(content.status).toBe('read');
    const edit: Record<string, RuntimeJsonValue> = {
      ...source,
      version: 1,
      source_sha256: content.source_sha256,
      filename: `copy.${fixture.format}`,
      ...(fixture.format === 'xlsx'
        ? { sheet: 'Data', cells: [{ address: 'A1', value: 'Updated' }] }
        : { edits: [{ anchor, expect_text: content.text, find: 'Hello', replace: 'Updated' }] }),
    };
    expect((await execute(fixture.edit, { ...edit, source_sha256: '0'.repeat(64) })).status).toBe(
      'error',
    );
    const edited = await execute(fixture.edit, edit);
    expect(edited.status).toBe('created');
    expect(edited.fileEntryId).not.toBe(created.fileEntryId);
    const reread = await execute('read_office_content', {
      file_entry_id: edited.fileEntryId,
      anchor,
    });
    if (fixture.format === 'xlsx')
      expect(reread.rows).toMatchObject([
        [{ value: 'Updated' }, { value: 1 }, { value: true }, { value: null }],
      ]);
    else expect(reread.text).toBe('Updated');
  },
);

test('Code Mode declarations expose the fields that callers previously had to guess', () => {
  const { tools } = setup();
  const signature = (name: string) => {
    const tool = tools.find((candidate) => candidate.providerName === name)!;
    return renderToolSignature({
      name,
      inputSchema: tool.inputSchema as CodemodeJsonSchema,
      outputSchema: tool.outputSchema as CodemodeJsonSchema,
    });
  };
  expect(signature('create_document')).toContain('status: "created"');
  expect(signature('create_document')).toContain('fileEntryId: string');
  expect(signature('create_document')).toContain('status: "error"');
  expect(signature('create_workbook')).toContain('verification?:');
  expect(signature('inspect_office_file')).toContain('excerpt: string');
  expect(signature('inspect_office_file')).toContain('anchor:');
  expect(signature('read_office_content')).toContain('rows: Array<Array<');
  expect(signature('read_office_content')).toContain('status: "read"');
});

afterEach(() => jest.restoreAllMocks());

test('declares the file search result as a paged files object without a status', async () => {
  const entry = FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000001',
    filename: 'notes.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    size: 10,
    provenance: 'generated',
    createdAt: 1,
    updatedAt: 2,
  });
  jest.spyOn(fileLibraryService, 'list').mockResolvedValue({
    items: [{ id: 'logical-file', folderId: null, name: entry.filename, entry, versionCount: 1 }],
  });
  const access = new WorkspaceFileAccess(
    null,
    {
      fileEntryIds: new Set(),
      availableFiles: new Map(),
      draftFileEntryIds: new Set(),
      grantFile() {},
    },
    fileLibraryService,
  );
  const tools = createFileLibraryTools(access, managedFileResolver, 'builtin');
  const tool = tools.find((candidate) => candidate.providerName === 'library_search_files')!;
  const result = await tool.execute({
    input: { query: 'notes' },
    signal: new AbortController().signal,
    turnId: 'turn',
    toolCallId: 'call',
  });
  expect(result.value).toEqual({
    files: [
      {
        fileId: 'logical-file',
        folderId: null,
        fileEntryId: entry.id,
        revision: 2,
        name: entry.filename,
        mediaType: entry.mediaType,
        size: 10,
        processingScope: 'requires_authorization',
      },
    ],
    nextCursor: null,
  });
  expect(result.addTools).toEqual(['library_authorize_file']);
  validateToolArguments(
    {
      name: tool.providerName,
      description: '',
      parameters: tool.outputSchema as Record<string, unknown>,
    },
    {
      type: 'toolCall',
      id: 'result',
      name: tool.providerName,
      arguments: result.value as Record<string, RuntimeJsonValue>,
    },
  );
  const declaration = renderToolSignature({
    name: tool.providerName,
    inputSchema: tool.inputSchema as CodemodeJsonSchema,
    outputSchema: tool.outputSchema as CodemodeJsonSchema,
  });
  expect(declaration).toContain('files: Array<');
  expect(declaration).toContain('fileEntryId: string');
  expect(declaration).not.toContain('status:');
});
