import { type FileEntryProvenance, FileEntrySchema } from '@/shared/data/types/file';

import type { RuntimeJsonValue, RuntimeToolResult } from '../../runtime';
import type { WorkspaceFileAccess } from '../workspaceFileAccess';
import {
  createWriteFileTool,
  WRITE_FILE_MAX_CONTENT_BYTES,
  type WriteFileFiles,
} from '../writeFileTool';

describe('writeFileTool', () => {
  test('writes text and reports the stored entry', async () => {
    const files = createFilesPort();
    const tool = createWriteFileTool(files);

    const output = await execute(tool, { content: '# Report\n', filename: 'report.md' });

    expect(files.createTextEntry).toHaveBeenCalledWith(
      {
        data: '# Report\n',
        mediaType: 'text/markdown',
        name: 'report.md',
        provenance: 'generated',
        aiOperation: 'generate',
        onPreparedText: expect.any(Function),
      },
      expect.any(AbortSignal),
    );
    expect(output).toEqual({
      value: {
        status: 'created',
        operation: 'create',
        effect: 'file_created',
        fileEntryId: '00000000-0000-7000-8000-000000000001',
        filename: 'report.md',
        revision: 1,
        size: 9,
      },
      artifacts: [
        {
          ref: {
            kind: 'managed-file',
            fileEntryId: '00000000-0000-7000-8000-000000000001',
          },
          mediaType: 'text/markdown',
          name: 'report.md',
          kind: 'created',
        },
      ],
    });
  });

  test('exposes stable Runtime identity for the existing provider function', () => {
    const tool = createWriteFileTool(createFilesPort());

    expect(tool).toMatchObject({
      ref: { source: 'builtin', capabilityId: 'write_file' },
      providerName: 'write_file',
      displayName: 'Write file',
    });
  });

  test('adds a text extension when the model omits one', async () => {
    const files = createFilesPort();

    await execute(createWriteFileTool(files), { content: 'notes', filename: 'meeting notes' });

    expect(files.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({ mediaType: 'text/plain', name: 'meeting notes.txt' }),
      expect.any(AbortSignal),
    );
  });

  test.each(['.gitignore', '.env', 'Dockerfile', 'Makefile'])(
    'keeps the literal project filename %s',
    async (filename) => {
      const output = await execute(createWriteFileTool(createFilesPort()), {
        filename,
        content: 'x',
      });
      expect(output.value).toMatchObject({ filename });
      expect(output.artifacts[0]).toMatchObject({ name: filename, mediaType: 'text/plain' });
    },
  );

  test('can save an arbitrary extensionless name exactly', async () => {
    const output = await execute(createWriteFileTool(createFilesPort()), {
      filename: 'bootstrap',
      exact_filename: true,
      content: '',
    });
    expect(output.value).toMatchObject({ filename: 'bootstrap', size: 0 });
  });

  test.each([
    'budget.XLSX',
    'notes.docx',
    'slides.pptx',
    'paper.pdf',
    'photo.png',
    'clip.mp3',
    'data.zip',
  ])('refuses to publish plain text under the binary filename %s', async (filename) => {
    const files = createFilesPort();
    const output = await execute(createWriteFileTool(files), { filename, content: 'one,two' });
    expect(output.value).toMatchObject({ status: 'error', code: 'unsupported_file_format' });
    expect(output.artifacts).toEqual([]);
    expect(files.createTextEntry).not.toHaveBeenCalled();
  });

  test('drops a trailing dot rather than storing an empty extension', async () => {
    const files = createFilesPort();

    await execute(createWriteFileTool(files), { content: 'x', filename: 'draft.' });

    expect(files.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'draft.txt' }),
      expect.any(AbortSignal),
    );
  });

  test.each([
    ['svg', 'image/svg+xml'],
    ['csv', 'text/csv'],
    ['html', 'text/html'],
    ['json', 'application/json'],
    ['yml', 'application/yaml'],
    // Source code stays text/plain: `ts` is video/mp2t in the IANA registry.
    ['ts', 'text/plain'],
    ['unknownext', 'text/plain'],
  ])('maps .%s to %s', async (extension, mediaType) => {
    const files = createFilesPort();

    await execute(createWriteFileTool(files), { content: 'x', filename: `data.${extension}` });

    expect(files.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({ mediaType }),
      expect.any(AbortSignal),
    );
  });

  test.each([
    ['a path separator', 'docs/report.md'],
    ['a parent directory', '..'],
    ['only whitespace', '   '],
    ['a path beyond the schema limit', 'a'.repeat(4097)],
    ['a name that cannot fit an extension', `${'a'.repeat(255)}`],
  ])('rejects %s without writing', async (_case, filename) => {
    const files = createFilesPort();

    const output = await execute(createWriteFileTool(files), { content: 'x', filename });

    expect(output).toEqual({
      value: {
        status: 'error',
        code: 'invalid_filename',
        message: expect.stringContaining('filename'),
      },
      artifacts: [],
    });
    expect(files.createTextEntry).not.toHaveBeenCalled();
  });

  test('normalizes only requested table record endings and keeps quoted field contents', async () => {
    const files = createFilesPort();
    const tool = createWriteFileTool(files);
    const content = 'id,note\r\n1,"📦 ""blue""\nnext"\n2,ok\r3,end';
    const expected = 'id,note\r\n1,"📦 ""blue""\nnext"\r\n2,ok\r\n3,end';
    const output = await execute(tool, { filename: 'a.CSV', content, line_ending: 'crlf' });
    expect(output.value).toMatchObject({
      status: 'created',
      size: new TextEncoder().encode(expected).length,
    });
    await execute(tool, { filename: 'b.csv', content });
    await execute(tool, {
      filename: 'c.tsv',
      content: 'a\tb\r\n1\t"c\r\nd"\r\n',
      line_ending: 'lf',
    });
    expect(files.createTextEntry.mock.calls.map(([input]) => input.data)).toEqual([
      expected,
      content,
      'a\tb\n1\t"c\r\nd"\n',
    ]);
  });

  test.each([
    ['sizes.tsv', 'name\twidth\nA\t12"\nB\t27"\n', 'name\twidth\r\nA\t12"\r\nB\t27"\r\n'],
    ['labels.tsv', '1\tbox,"red\n2\t"""x\ny"""\n', '1\tbox,"red\r\n2\t"""x\ny"""\r\n'],
    ['labels.csv', '\uFEFF"first\nline",a\n2,x\t"\n', '\uFEFF"first\nline",a\r\n2,x\t"\r\n'],
  ])('only opens a quoted field at a field boundary in %s', async (filename, content, expected) => {
    const files = createFilesPort();
    const output = await execute(createWriteFileTool(files), {
      filename,
      content,
      line_ending: 'crlf',
    });
    expect(output.value).toMatchObject({ status: 'created' });
    expect(files.createTextEntry.mock.calls[0][0].data).toBe(expected);
  });

  test('does not save invalid or expanded oversized tables', async () => {
    const files = createFilesPort();
    const tool = createWriteFileTool(files);
    for (const input of [
      { filename: 'a.csv', content: 'a,"open\nb,2' },
      { filename: 'b.tsv', content: 'a\t12"\nb\t"open\nc\t2' },
      { filename: 'a.md', content: 'Hello\n' },
    ]) {
      expect((await execute(tool, { ...input, line_ending: 'crlf' })).value).toMatchObject({
        status: 'error',
        code: 'invalid_tool_input',
      });
    }
    const row = '茶'.repeat((WRITE_FILE_MAX_CONTENT_BYTES - 1) / 3);
    for (const input of [
      { content: row + '\n', line_ending: 'crlf' },
      { content: row + '\r\n', line_ending: 'lf' },
    ]) {
      expect((await execute(tool, { filename: 'large.csv', ...input })).value).toMatchObject({
        status: 'error',
        code: 'file_too_large',
      });
    }
    expect(files.createTextEntry).not.toHaveBeenCalled();
  });

  test('rejects unknown input keys', async () => {
    const files = createFilesPort();

    const output = await execute(createWriteFileTool(files), {
      content: 'x',
      filename: 'notes.txt',
      path: '/etc/passwd',
    });

    expect(output).toEqual({
      value: {
        status: 'error',
        code: 'invalid_tool_input',
        message: expect.stringContaining('Invalid input'),
      },
      artifacts: [],
    });
    expect(files.createTextEntry).not.toHaveBeenCalled();
  });

  test('allows the exact UTF-8 limit and reports the byte count one byte over it', async () => {
    const files = createFilesPort();
    const tool = createWriteFileTool(files);
    const filename = 'exact.txt';
    const content = '🍒'.repeat(WRITE_FILE_MAX_CONTENT_BYTES / 4);
    expect((await execute(tool, { content, filename })).value).toMatchObject({ status: 'created' });
    expect((await execute(tool, { content: content + '!', filename })).value).toMatchObject({
      status: 'error',
      code: 'file_too_large',
      message: expect.stringContaining(String(WRITE_FILE_MAX_CONTENT_BYTES + 1)),
    });
    expect(files.createTextEntry).toHaveBeenCalledTimes(1);
  });

  test('measures the content limit in bytes, not characters', async () => {
    const files = createFilesPort();
    // Three bytes per character: under the limit by length, over it by size.
    const content = '中'.repeat(WRITE_FILE_MAX_CONTENT_BYTES / 2);

    const output = await execute(createWriteFileTool(files), { content, filename: 'big.txt' });

    expect(output).toEqual({
      value: { status: 'error', code: 'file_too_large', message: expect.stringContaining('limit') },
      artifacts: [],
    });
    expect(files.createTextEntry).not.toHaveBeenCalled();
  });

  test('refuses NUL, which read_file would reject as binary', async () => {
    const files = createFilesPort();

    const output = await execute(createWriteFileTool(files), {
      content: 'a\u0000b',
      filename: 'notes.txt',
    });

    expect(output).toEqual({
      value: { status: 'error', code: 'not_text', message: expect.stringContaining('NUL') },
      artifacts: [],
    });
    expect(files.createTextEntry).not.toHaveBeenCalled();
  });

  test('lets storage failures surface as a tool error', async () => {
    const files = createFilesPort();
    files.createTextEntry.mockRejectedValueOnce(new Error('disk full'));

    await expect(
      execute(createWriteFileTool(files), { content: 'x', filename: 'notes.txt' }),
    ).rejects.toThrow('disk full');
  });

  test('does not start a write after the turn is cancelled', async () => {
    const files = createFilesPort();
    const tool = createWriteFileTool(files);
    const controller = new AbortController();
    controller.abort(new Error('turn cancelled'));

    await expect(
      tool.execute({
        input: { content: 'late', filename: 'late.txt' },
        signal: controller.signal,
        toolCallId: 'call-1',
        turnId: 'turn-1',
      }),
    ).rejects.toThrow('turn cancelled');
    expect(files.createTextEntry).not.toHaveBeenCalled();
  });

  test('only advertises staged writes with a bound conversation and checks the path before staging', async () => {
    const files = createFilesPort();
    const write = jest.fn(async () => ({ value: { status: 'staged' }, artifacts: [] }));
    const access = { folderId: null } as WorkspaceFileAccess;
    const tool = createWriteFileTool(files, access, write);
    const first = { filename: 'long', content: 'Introduction', mode: 'part', part: 1 };
    expect((await execute(createWriteFileTool(files), first)).value).toMatchObject({
      status: 'error',
    });
    expect(tool.inputSchema).toMatchObject({
      properties: {
        mode: { enum: ['create', 'append', 'part', 'finish', 'status', 'discard'] },
        part: { type: 'integer' },
      },
    });
    const workspace = { folderId: 'reports' } as WorkspaceFileAccess;
    expect(createWriteFileTool(files, workspace, write).inputSchema).toMatchObject({
      properties: {
        mode: { enum: ['create', 'overwrite', 'append', 'part', 'finish', 'status', 'discard'] },
      },
    });
    expect((await execute(tool, first)).value).toMatchObject({ status: 'staged' });
    expect(write).toHaveBeenCalledWith(
      { path: 'long.txt', content: first.content, mode: 'part', part: 1 },
      expect.any(AbortSignal),
      expect.any(Function),
    );
    for (const input of [
      { ...first, filename: 'report.docx' },
      { ...first, filename: 'report.csv', line_ending: 'crlf' },
      { ...first, filename: '../outside.txt' },
      { ...first, content: 'abc\0' },
      { ...first, mode: 'create' },
      { ...first, mode: 'status' },
      { ...first, base_revision: 1 },
      {
        ...first,
        mode: 'finish',
        base_file_entry_id: '00000000-0000-7000-8000-000000000001',
        base_revision: 1,
      },
      { ...first, part: 0 },
      { mode: 'part', filename: 'long', content: 'no number' },
    ])
      expect((await execute(tool, input)).value).toMatchObject({ status: 'error' });
    expect(write).toHaveBeenCalledTimes(1);
    expect(files.createTextEntry).not.toHaveBeenCalled();
  });

  test('exposes a portable JSON Schema that forbids extra keys', () => {
    const { inputSchema } = createWriteFileTool(createFilesPort());

    expect(inputSchema).toEqual({
      type: 'object',
      properties: {
        content: expect.objectContaining({ type: 'string' }),
        mode: expect.objectContaining({ enum: ['create'] }),
        line_ending: expect.objectContaining({ enum: ['lf', 'crlf'] }),
        filename: expect.objectContaining({ type: 'string' }),
        exact_filename: expect.objectContaining({ type: 'boolean' }),
        save_to_library: expect.objectContaining({ type: 'boolean' }),
      },
      required: expect.arrayContaining(['content', 'filename']),
      additionalProperties: false,
    });
  });

  test('supports save_to_library=false and forwards it while still granting the created artifact', async () => {
    const files = createFilesPort();
    const tool = createWriteFileTool(files);

    const output = await execute(tool, {
      content: '<html></html>',
      filename: 'index.html',
      save_to_library: false,
    });

    expect(files.createTextEntry).toHaveBeenCalledWith(
      {
        data: '<html></html>',
        mediaType: 'text/html',
        name: 'index.html',
        provenance: 'generated',
        aiOperation: 'generate',
        saveToLibrary: false,
        onPreparedText: expect.any(Function),
      },
      expect.any(AbortSignal),
    );
    expect(output.value).toMatchObject({
      status: 'created',
      operation: 'create',
      effect: 'file_created',
      savedToLibrary: false,
      filename: 'index.html',
    });
    expect(output.artifacts).toHaveLength(1);
    expect(output.artifacts[0]).toMatchObject({
      ref: { kind: 'managed-file', fileEntryId: '00000000-0000-7000-8000-000000000001' },
      name: 'index.html',
    });

    const access = { folderId: 'workspace-1', write: jest.fn() } as unknown as WorkspaceFileAccess;
    const workspaceTool = createWriteFileTool(files, access);
    const badPath = await execute(workspaceTool, {
      content: '<html></html>',
      filename: 'nested/index.html',
      save_to_library: false,
    });
    expect(badPath.value).toMatchObject({ status: 'error', code: 'invalid_filename' });

    const badOverwrite = await execute(workspaceTool, {
      content: '<html></html>',
      filename: 'index.html',
      mode: 'overwrite',
      base_file_entry_id: '00000000-0000-7000-8000-000000000001',
      base_revision: 1,
      save_to_library: false,
    });
    expect(badOverwrite.value).toMatchObject({ status: 'error', code: 'invalid_tool_input' });
    expect(access.write).not.toHaveBeenCalled();

    // Source metadata returned by automatic root version reuse is surfaced to callers.
    const rootAccess = {
      folderId: null,
      write: jest.fn(async () => ({
        entry: FileEntrySchema.parse({
          createdAt: 1,
          filename: 'report.md',
          id: '00000000-0000-7000-8000-000000000002',
          mediaType: 'text/markdown',
          provenance: 'generated',
          size: 4,
          updatedAt: 2,
        }),
        filename: 'report.md',
        effect: 'version_created' as const,
        sourceFileEntryId: '00000000-0000-7000-8000-000000000001',
        previousRevision: 1,
      })),
    } as unknown as WorkspaceFileAccess;
    const reused = await execute(createWriteFileTool(files, rootAccess), {
      content: 'next',
      filename: 'report.md',
    });
    expect(reused.value).toMatchObject({
      effect: 'version_created',
      sourceFileEntryId: '00000000-0000-7000-8000-000000000001',
      previousRevision: 1,
    });
    expect(reused.value).not.toHaveProperty('savedToLibrary');
  });
});

function createFilesPort() {
  const createTextEntry = jest.fn(
    async (input: {
      data: string;
      mediaType: string;
      name: string;
      provenance: FileEntryProvenance;
      saveToLibrary?: boolean;
    }) =>
      FileEntrySchema.parse({
        createdAt: 1,
        filename: input.name,
        id: '00000000-0000-7000-8000-000000000001',
        mediaType: input.mediaType,
        provenance: input.provenance,
        ...(input.saveToLibrary === false ? { isConversationOnly: true } : {}),
        size: new TextEncoder().encode(input.data).length,
        updatedAt: 1,
      }),
  );
  return { createTextEntry } satisfies WriteFileFiles & { createTextEntry: jest.Mock };
}

function execute(
  tool: ReturnType<typeof createWriteFileTool>,
  input: RuntimeJsonValue,
): Promise<RuntimeToolResult> {
  return tool.execute({
    input,
    signal: new AbortController().signal,
    toolCallId: 'call-1',
    turnId: 'turn-1',
  });
}
