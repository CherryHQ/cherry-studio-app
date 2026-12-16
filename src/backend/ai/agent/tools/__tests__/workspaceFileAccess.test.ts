import type { FileLibraryService } from '@/backend/data/services/FileLibraryService';
import { FileEntrySchema, type FileEntryId } from '@/shared/data/types/file';

import type { TurnToolResources } from '../../resources/managedFileResolver';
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
    createTextEntry: jest.fn(async (_input: unknown, _signal?: AbortSignal) => entry),
    rewriteTextEntry: jest.fn(async (_input: unknown, _signal?: AbortSignal) => entry),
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
    await access.createVersion(
      sourceId,
      { data: 'new', mediaType: 'text/markdown', name: 'Notes.md', baseUpdatedAt: 1 },
      signal,
    );
    expect(content.createTextEntry).toHaveBeenCalledWith(
      expect.objectContaining({ folderId, workspaceFolderId: folderId, name: 'Notes.md' }),
      signal,
    );
    expect(content.createTextEntry.mock.calls[0]?.[0]).not.toHaveProperty('baseFileEntryId');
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
      await createWriteFileTool(content, access).execute({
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
    },
  );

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
      new Uint8Array(1048576).fill(97),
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
      { ...input, provenance: 'generated', aiOperation: 'generate' },
      signal,
    );
    await expect(access.write({ ...input, path: 'Reports/Notes.md' }, signal)).rejects.toThrow();
    await expect(access.resolveRead({ path: 'Notes.md' })).rejects.toThrow();
  });
});
