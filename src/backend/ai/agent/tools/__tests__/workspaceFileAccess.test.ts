import type { File } from 'expo-file-system';

import type { FileLibraryService } from '@/backend/data/services/FileLibraryService';
import { FileEntrySchema, type FileEntryId } from '@/shared/data/types/file';

import type { TurnToolResources } from '../../resources/managedFileResolver';
import type { RuntimeJsonValue } from '../../runtime';
import { WorkspaceFileAccess } from '../workspaceFileAccess';
import { createWriteFileTool } from '../writeFileTool';

const id = (n: number) => `00000000-0000-7000-8000-${n.toString().padStart(12, '0')}`;
const folderId = id(9);
const sourceId = id(1);
const signal = new AbortController().signal;
function setup(workspace: string | null = folderId) {
  const fileEntryIds = new Set<string>();
  const resources: TurnToolResources = {
    availableFiles: new Map(),
    fileEntryIds,
    draftFileEntryIds: new Set(),
    grantFile: jest.fn(),
  };
  const library = {
    contains: jest.fn(async () => false),
    fileForEntry: jest.fn(async () => ({
      id: sourceId,
      name: 'Notes.md',
      nameKey: 'notes.md',
      folderId: null,
      currentEntryId: sourceId,
    })),
    resolvePath: jest.fn(async () => ({
      folderId,
      name: 'Notes.md',
      file: { currentEntryId: sourceId, name: 'Notes.md' },
    })),
  };
  const entry = FileEntrySchema.parse({
    id: id(2),
    filename: 'Notes.md',
    mediaType: 'text/markdown',
    size: 3,
    provenance: 'generated',
    createdAt: 1,
    updatedAt: 1,
  });
  const content = {
    createFileEntry: jest.fn(async (_input: unknown, _signal?: AbortSignal) => entry),
    createTextEntry: jest.fn(async (_input: unknown, _signal?: AbortSignal) => entry),
    rewriteTextEntry: jest.fn(async (_input: unknown, _signal?: AbortSignal) =>
      FileEntrySchema.parse({ ...entry, id: sourceId, updatedAt: 2 }),
    ),
  };
  const files = {
    resolveAvailable: jest.fn(
      async () =>
        new Map([
          [
            sourceId,
            {
              fileEntryId: sourceId as FileEntryId,
              name: 'Notes.md',
              size: 3,
              mediaType: 'text/markdown',
              revision: 1,
            },
          ],
        ]),
    ),
    readAsBytes: jest.fn(async () => new TextEncoder().encode('old')),
  };
  const access = new WorkspaceFileAccess(
    workspace,
    resources,
    library as unknown as FileLibraryService,
    content,
    files,
  );
  return { files, access, resources, fileEntryIds, library, content };
}

describe('turn workspace file access', () => {
  it('permits conversation references and workspace members, but rejects arbitrary ids', async () => {
    const { access, fileEntryIds, library } = setup();
    await expect(access.resolveRead({ file_entry_id: sourceId })).rejects.toThrow();
    await expect(access.resolveEdit({ file_entry_id: sourceId })).rejects.toThrow();
    fileEntryIds.add(sourceId);
    await expect(access.resolveRead({ file_entry_id: sourceId })).resolves.toBe(sourceId);
    fileEntryIds.clear();
    library.contains.mockResolvedValue(true);
    await expect(access.resolveRead({ path: 'Notes.md' })).resolves.toBe(sourceId);
  });

  it('an approved outside read authorizes a copy, without silently granting future reads', async () => {
    const { access, resources, content } = setup();
    access.approveLibraryRead(sourceId);
    await expect(access.resolveEdit({ file_entry_id: sourceId })).resolves.toBe(sourceId);
    await expect(access.resolveRead({ file_entry_id: sourceId })).rejects.toThrow();
    const result = await access.createVersion(
      sourceId,
      { data: 'new', mediaType: 'text/markdown', name: 'Notes.md', baseUpdatedAt: 1 },
      signal,
    );
    expect(content.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({ folderId, workspaceFolderId: folderId, name: 'Notes.md' }),
      signal,
    );
    expect(content.createTextEntry.mock.calls[0]?.[0]).not.toHaveProperty('baseFileEntryId');
    expect(result.effect).toBe('copy_created');
    expect(resources.grantFile).not.toHaveBeenCalled();
  });

  it('requires the version and revision for an occupied path before writing', async () => {
    const { access, content } = setup();
    const input = { data: 'new', mediaType: 'text/markdown', name: 'Notes.md', path: 'Notes.md' };
    await expect(access.write(input, signal)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      access.write({ ...input, baseFileEntryId: id(3), baseUpdatedAt: 1 }, signal),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(content.createTextEntry).not.toHaveBeenCalled();
    await access.write({ ...input, baseFileEntryId: sourceId, baseUpdatedAt: 1 }, signal);
    expect(content.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        baseFileEntryId: sourceId,
        baseUpdatedAt: 1,
        conflictIfExists: true,
        workspaceFolderId: folderId,
      }),
      signal,
    );
  });

  it('publishes assembled plain text through the existing file importer with workspace guards', async () => {
    const { access, library, content } = setup();
    const name = 'source.ts';
    library.resolvePath.mockResolvedValue({
      folderId,
      name,
      file: { currentEntryId: sourceId, name },
    });
    const file = { uri: 'file:///cache/output', text: jest.fn() };
    const input = {
      name,
      data: file as unknown as File,
      mediaType: 'text/plain',
      path: 'nested/source.ts',
      baseFileEntryId: sourceId,
      baseUpdatedAt: 1,
      mode: 'overwrite' as const,
    };
    await expect(access.write({ ...input, baseFileEntryId: id(3) }, signal)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(content.createFileEntry).not.toHaveBeenCalled();
    await access.write(input, signal);
    expect(content.createFileEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        name,
        expectedName: name,
        uri: file.uri,
        conflictIfExists: true,
        folderId,
        workspaceFolderId: folderId,
        baseFileEntryId: sourceId,
        baseUpdatedAt: 1,
        provenance: 'generated',
        aiOperation: 'generate',
      }),
      signal,
    );
    expect(file.text).not.toHaveBeenCalled();
    expect(content.createTextEntry).not.toHaveBeenCalled();
  });

  it('applies generated Markdown metadata only once and checks the completed size', async () => {
    const { access, content } = setup(null);
    const file = { text: jest.fn(async () => '# Title\n') };
    await access.write(
      { name: 'Notes.md', mediaType: 'text/markdown', data: file as unknown as File },
      signal,
    );
    expect(file.text).toHaveBeenCalledTimes(1);
    expect(content.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        data: '# Title\n',
        aiOperation: 'generate',
        onPreparedText: expect.any(Function),
      }),
      signal,
    );
    expect(content.createFileEntry).not.toHaveBeenCalled();
    const { onPreparedText } = content.createTextEntry.mock.calls[0][0] as {
      onPreparedText: (text: string) => void;
    };
    expect(() => onPreparedText('x'.repeat(5 * 1024 * 1024 + 1))).toThrow('5 MiB');
  });

  it.each([false, true])(
    'appends only to the validated base, rewriting drafts in place (draft=%s)',
    async (draft) => {
      const { access, files, content, resources, library } = setup();
      if (draft) (resources.draftFileEntryIds as Set<string>).add(sourceId);
      library.contains.mockResolvedValue(true);
      const input = {
        name: 'Notes.md',
        path: 'Notes.md',
        data: ' + new',
        mediaType: 'text/markdown',
        baseFileEntryId: sourceId,
        baseUpdatedAt: 1,
        mode: 'append' as const,
      };
      await expect(access.write({ ...input, mode: 'create' }, signal)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      await expect(access.write({ ...input, baseUpdatedAt: 0 }, signal)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(files.readAsBytes).not.toHaveBeenCalled();
      const result = await createWriteFileTool(content, access).execute({
        input: {
          filename: input.path,
          content: input.data,
          mode: input.mode,
          base_file_entry_id: sourceId,
          base_revision: input.baseUpdatedAt,
        },
        signal,
        turnId: 'turn',
        toolCallId: 'append',
      });
      expect(draft ? content.rewriteTextEntry : content.createTextEntry).toHaveBeenCalledWith(
        expect.objectContaining({ data: 'old + new', aiOperation: 'edit', baseUpdatedAt: 1 }),
        signal,
      );
      expect(draft ? content.createTextEntry : content.rewriteTextEntry).not.toHaveBeenCalled();
      expect(files.readAsBytes).toHaveBeenCalledTimes(1);
      expect(result.value).toMatchObject({
        operation: 'append',
        effect: draft ? 'draft_updated' : 'version_created',
        sourceFileEntryId: sourceId,
        previousRevision: 1,
      });
      expect(result.artifacts).toHaveLength(draft ? 0 : 1);
    },
  );

  const append = {
    filename: 'Notes.md',
    content: 'First paragraph',
    mode: 'append',
    base_file_entry_id: sourceId,
    base_revision: 1,
  };
  const call = { input: append, signal, turnId: 'turn', toolCallId: 'append' };

  it('continues a named root draft by id, even when it is still empty', async () => {
    const { access, content, resources, files, library } = setup(null);
    (resources.draftFileEntryIds as Set<string>).add(sourceId);
    files.readAsBytes.mockResolvedValueOnce(new Uint8Array(0));
    const result = await createWriteFileTool(content, access).execute(call);
    expect(result.value).toMatchObject({
      fileEntryId: sourceId,
      revision: 2,
      operation: 'append',
      effect: 'draft_updated',
    });
    expect(result.artifacts).toEqual([]);
    expect(library.resolvePath).not.toHaveBeenCalled();
    expect(content.rewriteTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        id: sourceId,
        data: append.content,
        expectedName: append.filename,
        baseUpdatedAt: 1,
        workspaceFolderId: null,
        folderId: null,
      }),
      signal,
    );
    expect(content.createTextEntry).not.toHaveBeenCalled();
  });

  it('never appends to an inherited file, a different name or a stale root draft', async () => {
    const { access, content, resources, files, fileEntryIds } = setup(null);
    fileEntryIds.add(sourceId);
    const tool = createWriteFileTool(content, access);
    await expect(tool.execute(call)).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
    (resources.draftFileEntryIds as Set<string>).add(sourceId);
    for (const change of [{ filename: 'other.md' }, { base_revision: 0 }]) {
      await expect(
        tool.execute({ ...call, input: { ...append, ...change } }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    }
    expect(files.readAsBytes).not.toHaveBeenCalled();
    expect(content.createTextEntry).not.toHaveBeenCalled();
    expect(content.rewriteTextEntry).not.toHaveBeenCalled();
  });

  it('rejects root overwrites and incomplete version arguments without creating another file', async () => {
    const { access, content } = setup(null);
    const tool = createWriteFileTool(content, access);
    const invalidInputs: RuntimeJsonValue[] = [
      { ...append, mode: 'overwrite' },
      { filename: 'Notes.md', content: 'x', base_revision: 1 },
      { filename: 'Notes.md', content: 'x', base_file_entry_id: sourceId },
    ];
    for (const input of invalidInputs) {
      await expect(tool.execute({ ...call, input })).resolves.toMatchObject({
        value: { status: 'error' },
      });
    }
    expect(content.createTextEntry).not.toHaveBeenCalled();
    expect(content.rewriteTextEntry).not.toHaveBeenCalled();
  });

  it('never converts table endings on append or workspace replacement', async () => {
    const { access, content } = setup();
    const tool = createWriteFileTool(content, access);
    for (const mode of ['append', 'overwrite']) {
      const input = { ...append, filename: 'notes.csv', mode, line_ending: 'crlf' };
      await expect(tool.execute({ ...call, input })).resolves.toMatchObject({
        value: { status: 'error', code: 'invalid_tool_input' },
      });
    }
    expect(content.createTextEntry).not.toHaveBeenCalled();
    expect(content.rewriteTextEntry).not.toHaveBeenCalled();
  });

  it('can append to a text file past the single-call limit', async () => {
    const { access, files, content } = setup();
    files.readAsBytes.mockResolvedValueOnce(new Uint8Array(1024 * 1024).fill(97));
    await access.write(
      {
        name: 'Notes.md',
        mediaType: 'text/markdown',
        data: '中',
        baseFileEntryId: sourceId,
        baseUpdatedAt: 1,
        mode: 'append',
      },
      signal,
    );
    expect(content.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.stringMatching(/a中$/),
        baseFileEntryId: sourceId,
        baseUpdatedAt: 1,
      }),
      signal,
    );
  });

  it('refuses binary data and over-budget append results before storage', async () => {
    const { access, files, content } = setup();
    const input = {
      name: 'Notes.md',
      data: 'new',
      mediaType: 'text/markdown',
      baseFileEntryId: sourceId,
      baseUpdatedAt: 1,
      mode: 'append' as const,
    };
    for (const bytes of [
      new Uint8Array([0]),
      new Uint8Array([255]),
      new Uint8Array(5 * 1024 * 1024).fill(97),
    ]) {
      files.readAsBytes.mockResolvedValueOnce(bytes);
      await expect(access.write(input, signal)).rejects.toThrow();
    }
    expect(content.createTextEntry).not.toHaveBeenCalled();
    expect(content.rewriteTextEntry).not.toHaveBeenCalled();
  });

  it('keeps plain outputs at root without a workspace and refuses directory paths', async () => {
    const { access, content } = setup(null);
    const input = { data: 'new', mediaType: 'text/markdown', name: 'Notes.md' };
    await access.write(input, signal);
    expect(content.createTextEntry).toHaveBeenCalledWith(
      {
        ...input,
        provenance: 'generated',
        aiOperation: 'generate',
        onPreparedText: expect.any(Function),
      },
      signal,
    );
    await expect(access.write({ ...input, path: 'Reports/Notes.md' }, signal)).rejects.toThrow();
    await expect(access.resolveRead({ path: 'Notes.md' })).rejects.toThrow();
  });

  it('rewrites same-turn repeated root writes in place instead of creating duplicates', async () => {
    const { access, content } = setup(null);
    const tool = createWriteFileTool(content, access);
    const first = await tool.execute({
      input: { filename: 'Report.md', content: 'v1' },
      signal,
      turnId: 'turn',
      toolCallId: 'w1',
    });
    const second = await tool.execute({
      input: { filename: 'report.md', content: 'v2' },
      signal,
      turnId: 'turn',
      toolCallId: 'w2',
    });

    expect(first.value).toMatchObject({ effect: 'file_created' });
    expect(first.artifacts).toHaveLength(1);
    expect(second.value).toMatchObject({ effect: 'draft_updated', filename: 'Notes.md' });
    expect(second.artifacts).toEqual([]);
    expect(content.createTextEntry).toHaveBeenCalledTimes(1);
    expect(content.rewriteTextEntry).toHaveBeenCalledTimes(1);
    expect(content.rewriteTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        id: id(2),
        data: 'v2',
        workspaceFolderId: null,
        folderId: null,
        expectedName: 'Notes.md',
        aiOperation: 'generate',
      }),
      signal,
    );
  });

  it('rewrites same-turn repeated workspace writes in place without conflicting', async () => {
    const { access, content, library } = setup();
    library.resolvePath.mockResolvedValueOnce({
      folderId,
      name: 'Fresh.md',
      file: null as unknown as { currentEntryId: string; name: string },
    });
    const first = await access.write(
      { name: 'Fresh.md', path: 'docs/Fresh.md', data: 'v1', mediaType: 'text/markdown' },
      signal,
    );
    const second = await access.write(
      { name: 'Fresh.md', path: 'docs/fresh.md', data: 'v2', mediaType: 'text/markdown' },
      signal,
    );

    expect(first.effect).toBe('file_created');
    expect(second.effect).toBe('draft_updated');
    expect(content.createTextEntry).toHaveBeenCalledTimes(1);
    expect(content.rewriteTextEntry).toHaveBeenCalledTimes(1);
    expect(content.rewriteTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        id: id(2),
        data: 'v2',
        workspaceFolderId: folderId,
        folderId,
        aiOperation: 'generate',
      }),
      signal,
    );
  });

  it('advances a new version on cross-turn root writes matching an available root file', async () => {
    const { access, content, resources } = setup(null);
    (resources.availableFiles as Map<string, unknown>).set(sourceId, {
      fileEntryId: sourceId as FileEntryId,
      name: 'Notes.md',
      size: 3,
      mediaType: 'text/markdown',
      revision: 1,
    });

    const first = await access.write(
      { name: 'notes.md', data: 'v2', mediaType: 'text/markdown' },
      signal,
    );
    const second = await access.write(
      { name: 'notes.md', data: 'v3', mediaType: 'text/markdown' },
      signal,
    );

    expect(first.effect).toBe('version_created');
    expect(content.createTextEntry).toHaveBeenCalledTimes(1);
    expect(content.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Notes.md',
        folderId: null,
        baseFileEntryId: sourceId,
        expectedName: 'Notes.md',
        aiOperation: 'edit',
      }),
      signal,
    );
    expect(second.effect).toBe('draft_updated');
    expect(content.rewriteTextEntry).toHaveBeenCalledTimes(1);
  });

  it('supports conversation-only writes, same-turn rewrite, append, and edit_file lifecycle', async () => {
    const { access, content, library, resources } = setup(folderId);
    library.fileForEntry.mockResolvedValue(
      null as unknown as Awaited<ReturnType<typeof library.fileForEntry>>,
    );
    const convEntry = FileEntrySchema.parse({
      id: sourceId,
      filename: 'index.html',
      mediaType: 'text/html',
      size: 5,
      provenance: 'generated',
      isConversationOnly: true,
      createdAt: 1,
      updatedAt: 1,
    });
    content.createTextEntry.mockResolvedValueOnce(convEntry);

    await expect(
      access.write(
        {
          name: 'index.html',
          path: 'sub/index.html',
          data: '<p>a</p>',
          mediaType: 'text/html',
          saveToLibrary: false,
        },
        signal,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_OPERATION' });

    const created = await access.write(
      { name: 'index.html', data: '<p>a</p>', mediaType: 'text/html', saveToLibrary: false },
      signal,
    );
    expect(created.effect).toBe('file_created');
    expect(content.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'index.html',
        mediaType: 'text/html',
        provenance: 'generated',
        aiOperation: 'generate',
        saveToLibrary: false,
      }),
      signal,
    );
    expect(content.createTextEntry.mock.calls[0]?.[0]).not.toHaveProperty('folderId');
    expect(content.createTextEntry.mock.calls[0]?.[0]).not.toHaveProperty('workspaceFolderId');

    const rewritten = await access.write(
      { name: 'INDEX.HTML', data: '<p>b</p>', mediaType: 'text/html', saveToLibrary: false },
      signal,
    );
    expect(rewritten.effect).toBe('draft_updated');
    expect(content.rewriteTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        id: sourceId,
        data: '<p>b</p>',
        expectedName: 'index.html',
        aiOperation: 'generate',
      }),
      signal,
    );
    expect(content.rewriteTextEntry.mock.calls[0]?.[0]).not.toHaveProperty('folderId');
    expect(content.rewriteTextEntry.mock.calls[0]?.[0]).not.toHaveProperty('workspaceFolderId');

    (resources.draftFileEntryIds as Set<string>).add(sourceId);
    const appended = await access.write(
      {
        name: 'Notes.md',
        data: ' + more',
        mediaType: 'text/markdown',
        mode: 'append',
        baseFileEntryId: sourceId,
        baseUpdatedAt: 1,
        saveToLibrary: false,
      },
      signal,
    );
    expect(appended.effect).toBe('draft_updated');
    expect(content.rewriteTextEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: sourceId,
        data: 'old + more',
        baseUpdatedAt: 1,
        expectedName: 'Notes.md',
        aiOperation: 'edit',
      }),
      signal,
    );
    expect(content.rewriteTextEntry.mock.calls[1]?.[0]).not.toHaveProperty('workspaceFolderId');

    const editedRewrite = await access.rewrite(
      { id: sourceId as FileEntryId, data: 'edited', baseUpdatedAt: 1 },
      signal,
    );
    expect(editedRewrite.effect).toBe('draft_updated');
    expect(content.rewriteTextEntry.mock.calls[2]?.[0]).not.toHaveProperty('folderId');
    expect(content.rewriteTextEntry.mock.calls[2]?.[0]).not.toHaveProperty('workspaceFolderId');

    content.createTextEntry.mockResolvedValueOnce(convEntry);
    const editedVersion = await access.createVersion(
      sourceId as FileEntryId,
      { name: 'Notes.md', data: 'v2', mediaType: 'text/markdown', baseUpdatedAt: 1 },
      signal,
    );
    expect(editedVersion.effect).toBe('version_created');
    expect(content.createTextEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: 'Notes.md',
        data: 'v2',
        mediaType: 'text/markdown',
        provenance: 'generated',
        aiOperation: 'edit',
        saveToLibrary: false,
      }),
      signal,
    );
    expect(content.createTextEntry.mock.calls[1]?.[0]).not.toHaveProperty('baseUpdatedAt');
    expect(content.createTextEntry.mock.calls[1]?.[0]).not.toHaveProperty('folderId');
    expect(content.createTextEntry.mock.calls[1]?.[0]).not.toHaveProperty('workspaceFolderId');
  });
});
