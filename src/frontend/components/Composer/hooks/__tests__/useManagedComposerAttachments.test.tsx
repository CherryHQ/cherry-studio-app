import { useEffect, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  ComposerAttachmentReady,
  ComposerAttachmentSource,
  ComposerInitialAttachment,
} from '@/frontend/components/Composer/utils/composerAttachments';
import { useFileWorkspace } from '@/frontend/hooks/file/useFileWorkspace';
import { type FileEntryId, FileEntrySchema } from '@/shared/data/types/file';

import { ComposerDraft } from '../../ComposerDraft';
import { useManagedComposerAttachments } from '../useManagedComposerAttachments';

const mockCreateInternalEntry = jest.fn();
const mockPrepareWorkspaceAttachment = jest.fn();
const trashedFolderId = '00000000-0000-7000-8000-000000000097';
const mockDeleteEntry = jest.fn(async () => true);
const mockToastShow = jest.fn();
const mockLoggerWarn = jest.fn();
const mockCleanupDropStagedFile = jest.fn();
const mockFileModule = {
  createInternalEntry: mockCreateInternalEntry,
  delete: mockDeleteEntry,
  getUri: jest.fn(),
  prepareWorkspaceAttachment: mockPrepareWorkspaceAttachment,
};

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockFileModule,
  useCache: () => [null, jest.fn()],
  useMutation: () => ({ trigger: jest.fn() }),
  useQuery: (path: string) =>
    path === '/files/folders/:id' ? { data: { id: trashedFolderId, deletedAt: 2 } } : {},
}));

jest.mock('@/frontend/components/Composer/utils/composerAttachments', () => ({
  ...jest.requireActual('@/frontend/components/Composer/utils/composerAttachments'),
  cleanupDropStagedFile: (...args: unknown[]) => mockCleanupDropStagedFile(...args),
}));

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
}));

jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: {
    withContext: () => ({
      warn: (...args: unknown[]) => mockLoggerWarn(...args),
    }),
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { count?: number }) =>
      values?.count === undefined ? key : `${key}:${values.count}`,
  }),
}));

let renderer: ReactTestRenderer | undefined;
let snapshot: ReturnType<typeof useManagedComposerAttachments> | undefined;

describe('useManagedComposerAttachments', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    snapshot = undefined;
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  it('preserves source order and keeps successful imports when one item fails', async () => {
    const first = deferred<ReturnType<typeof resolvedFile>>();
    const second = deferred<ReturnType<typeof resolvedFile>>();
    mockCreateInternalEntry.mockImplementation(({ name }: { name: string }) =>
      name === 'first.pdf' ? first.promise : second.promise,
    );
    await renderHook();

    await act(async () => {
      snapshot?.addAttachments([source('first.pdf'), source('second.pdf')]);
    });
    expect(snapshot?.attachments.map(({ name, status }) => ({ name, status }))).toEqual([
      { name: 'first.pdf', status: 'importing' },
      { name: 'second.pdf', status: 'importing' },
    ]);

    await act(async () => {
      second.resolve(resolvedFile('00000000-0000-7000-8000-000000000002', 'second.pdf'));
      await second.promise;
    });
    await act(async () => {
      first.reject(new Error('copy failed at file:///source/first.pdf'));
      await flushPromises();
    });

    expect(snapshot?.attachments).toEqual([
      expect.objectContaining({
        fileEntryId: '00000000-0000-7000-8000-000000000002',
        name: 'second.pdf',
        status: 'ready',
      }),
    ]);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.attachments.importFailed:1',
      variant: 'danger',
    });
    expect(JSON.stringify(mockLoggerWarn.mock.calls)).not.toContain('file:///');
  });

  it('releases a drop-staged source whose managed import fails', async () => {
    mockCreateInternalEntry.mockRejectedValue(new Error('copy failed'));
    await renderHook();
    const dropped = dropSource('dropped.jpg');

    await act(async () => snapshot?.addAttachments([dropped]));
    await act(flushPromises);

    expect(snapshot?.attachments).toEqual([]);
    expect(mockCleanupDropStagedFile).toHaveBeenCalledWith(dropped.uri);
  });

  it('leaves non-staged sources alone when their import fails', async () => {
    mockCreateInternalEntry.mockRejectedValue(new Error('copy failed'));
    await renderHook();
    const picked = source('picked.pdf');

    await act(async () => snapshot?.addAttachments([picked]));
    await act(flushPromises);

    expect(snapshot?.attachments).toEqual([]);
    expect(mockCleanupDropStagedFile).not.toHaveBeenCalled();
  });

  it('releases a drop-staged source the composer rejects as a duplicate', async () => {
    mockCreateInternalEntry.mockResolvedValue(
      resolvedFile('00000000-0000-7000-8000-000000000041', 'dup.jpg'),
    );
    await renderHook();
    const first = dropSource('dup.jpg');
    await act(async () => snapshot?.addAttachments([first]));
    await act(flushPromises);
    mockCleanupDropStagedFile.mockClear();
    // Same payload id: the composer already holds it, so the staged copy
    // behind the rejected draft has no owner left.
    await act(async () => snapshot?.addAttachments([{ ...first }]));
    await act(flushPromises);

    expect(snapshot?.attachments).toHaveLength(1);
    expect(mockCleanupDropStagedFile).toHaveBeenCalledWith(first.uri);
  });

  it('keeps a completed import in the library after its placeholder was removed', async () => {
    const pending = deferred<ReturnType<typeof resolvedFile>>();
    mockCreateInternalEntry.mockReturnValue(pending.promise);
    await renderHook();

    await act(async () => snapshot?.addAttachments([source('removed.pdf')]));
    await act(async () => snapshot?.removeAttachment('source:removed.pdf'));
    await act(async () => {
      pending.resolve(resolvedFile('00000000-0000-7000-8000-000000000003', 'removed.pdf'));
      await pending.promise;
    });

    expect(snapshot?.attachments).toEqual([]);
    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('detaches a borrowed ready attachment without deleting its file entry', async () => {
    const ready = readyAttachment('00000000-0000-7000-8000-000000000004', 'ready.pdf');
    await renderHook([ready]);

    await act(async () => snapshot?.removeAttachment(ready.id));

    expect(snapshot?.attachments).toEqual([]);
    expect(mockDeleteEntry).not.toHaveBeenCalled();
    expect(mockCreateInternalEntry).not.toHaveBeenCalled();
  });

  it('appends managed attachments in order and deduplicates file entry IDs across additions', async () => {
    const existing = readyAttachment('00000000-0000-7000-8000-000000000045', 'existing.pdf');
    const first = readyAttachment('00000000-0000-7000-8000-000000000046', 'first.pdf');
    const second = readyAttachment('00000000-0000-7000-8000-000000000047', 'second.pdf');
    await renderHook([existing]);

    await act(async () => {
      snapshot?.addAttachments([
        first,
        { ...existing, id: 'reselected-existing' },
        second,
        { ...first, id: 'duplicate-first' },
      ]);
    });

    expect(snapshot?.attachments).toEqual([existing, first, second]);
    expect(mockCreateInternalEntry).not.toHaveBeenCalled();
  });

  it('notifies draft subscribers after an image edit and rejects a stale source', async () => {
    const source = {
      ...readyAttachment('00000000-0000-7000-8000-000000000042', 'source.png'),
      kind: 'image' as const,
      mediaType: 'image/png',
    };
    const other = readyAttachment('00000000-0000-7000-8000-000000000043', 'other.pdf');
    const replacement = {
      ...source,
      id: 'edited-image',
      fileEntryId: '00000000-0000-7000-8000-000000000044' as FileEntryId,
      name: 'edited.png',
      uri: 'file:///managed/edited.png',
    };
    await renderHook([source, other]);
    const listener = jest.fn();
    const unsubscribe = snapshot!.subscribeAttachmentChanges!(listener);

    await act(async () => {
      expect(snapshot!.replaceAttachment(source.id, source.fileEntryId, replacement)).toBe(true);
    });

    expect(snapshot!.attachments).toEqual([{ ...replacement, id: source.id }, other]);
    expect(listener).toHaveBeenCalledWith(snapshot!.attachments);
    expect(snapshot!.replaceAttachment(source.id, source.fileEntryId, replacement)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(mockDeleteEntry).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('keeps an imported file when the user removes its draft reference', async () => {
    mockCreateInternalEntry.mockResolvedValue(
      resolvedFile('00000000-0000-7000-8000-000000000016', 'owned.pdf'),
    );
    await renderHook();

    await act(async () => snapshot?.addAttachments([source('owned.pdf')]));
    await act(flushPromises);
    await act(async () => snapshot?.removeAttachment('source:owned.pdf'));

    expect(snapshot?.attachments).toEqual([]);
    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('finishes an import in its original draft across a switch without importing twice', async () => {
    const a = new ComposerDraft();
    const b = new ComposerDraft();
    const importing = deferred<ReturnType<typeof resolvedFile>>();
    mockCreateInternalEntry.mockReturnValueOnce(importing.promise);
    const tree = (id: string, buffer: ComposerDraft) => (
      <Probe key={id} buffer={buffer} initialAttachments={[]} />
    );
    await act(async () => {
      renderer = create(tree('A', a));
    });
    await act(async () => snapshot!.addAttachments([source('slow.pdf')]));
    await act(async () => renderer!.update(tree('B', b)));
    expect(snapshot!.attachments).toEqual([]);
    await act(async () => {
      importing.resolve(resolvedFile('00000000-0000-7000-8000-000000000014', 'slow.pdf'));
      await importing.promise;
    });
    expect(snapshot!.attachments).toEqual([]);
    await act(async () => renderer!.update(tree('A', a)));
    expect(snapshot!.attachments).toEqual([
      expect.objectContaining({ name: 'slow.pdf', status: 'ready' }),
    ]);
    expect(mockCreateInternalEntry).toHaveBeenCalledTimes(1);
  });

  it('keeps an import that finishes after the composer unmounts', async () => {
    const pending = deferred<ReturnType<typeof resolvedFile>>();
    mockCreateInternalEntry.mockReturnValue(pending.promise);
    await renderHook();

    await act(async () => snapshot?.addAttachments([source('abandoned.pdf')]));
    await act(async () => renderer?.unmount());
    renderer = undefined;
    await act(async () => {
      pending.resolve(resolvedFile('00000000-0000-7000-8000-000000000017', 'abandoned.pdf'));
      await pending.promise;
    });

    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('keeps a completed import when its draft unmounts', async () => {
    mockCreateInternalEntry.mockResolvedValue(
      resolvedFile('00000000-0000-7000-8000-000000000021', 'abandoned-ready.pdf'),
    );
    await renderHook();
    await act(async () => snapshot?.addAttachments([source('abandoned-ready.pdf')]));
    await act(flushPromises);

    await act(async () => renderer?.unmount());
    renderer = undefined;

    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('hands attachments to the sender without deleting them when cleared', async () => {
    const ready = readyAttachment('00000000-0000-7000-8000-000000000014', 'sent.pdf');
    await renderHook([ready]);

    await act(async () => snapshot?.clearAttachments());

    expect(snapshot?.attachments).toEqual([]);
    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('can reattach a sent library reference without copying or deleting it', async () => {
    mockCreateInternalEntry.mockResolvedValue(
      resolvedFile('00000000-0000-7000-8000-000000000019', 'sent.pdf'),
    );
    await renderHook();
    await act(async () => snapshot?.addAttachments([source('sent.pdf')]));
    await act(flushPromises);
    const sent = snapshot?.attachments[0];
    if (!sent || sent.status !== 'ready') throw new Error('missing ready attachment');

    await act(async () => snapshot?.clearAttachments());
    await act(async () => snapshot?.addAttachments([sent]));
    await act(async () => snapshot?.removeAttachment(sent.id));

    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('restores a failed-send reference only once when the same file was reselected from the library', async () => {
    mockCreateInternalEntry.mockResolvedValue(
      resolvedFile('00000000-0000-7000-8000-000000000020', 'retry.pdf'),
    );
    await renderHook();
    await act(async () => snapshot?.addAttachments([source('retry.pdf')]));
    await act(flushPromises);
    const restored = snapshot?.attachments[0];
    if (!restored || restored.status !== 'ready') throw new Error('missing ready attachment');
    const reselected = { ...restored, id: `file-entry:${restored.fileEntryId}` };

    await act(async () => snapshot?.clearAttachments());
    await act(async () => snapshot?.addAttachments([reselected]));
    await act(async () => snapshot?.addAttachments([restored]));

    expect(snapshot?.attachments).toEqual([reselected]);
    expect(mockCreateInternalEntry).toHaveBeenCalledTimes(1);
    await act(async () => snapshot?.removeAttachment(reselected.id));
    expect(snapshot?.attachments).toEqual([]);
    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('keeps files when a failed send finishes after draft unmount', async () => {
    mockCreateInternalEntry.mockResolvedValue(
      resolvedFile('00000000-0000-7000-8000-000000000022', 'abandoned-retry.pdf'),
    );
    await renderHook();
    await act(async () => snapshot?.addAttachments([source('abandoned-retry.pdf')]));
    await act(flushPromises);
    const restored = snapshot?.attachments[0];
    if (!restored || restored.status !== 'ready') throw new Error('missing ready attachment');

    await act(async () => snapshot?.clearAttachments());
    await act(async () => renderer?.unmount());
    renderer = undefined;
    await act(async () => snapshot?.setAttachments([restored]));

    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('imports transient initial attachments but mounts managed ones as ready', async () => {
    mockCreateInternalEntry.mockResolvedValue(
      resolvedFile('00000000-0000-7000-8000-000000000005', 'source.pdf'),
    );
    const ready = readyAttachment('00000000-0000-7000-8000-000000000006', 'ready.pdf');

    await renderHook([source('source.pdf'), ready]);
    await act(flushPromises);

    expect(mockCreateInternalEntry).toHaveBeenCalledTimes(1);
    expect(snapshot?.attachments.map(({ name, status }) => ({ name, status }))).toEqual([
      { name: 'source.pdf', status: 'ready' },
      { name: 'ready.pdf', status: 'ready' },
    ]);
  });

  it('imports an incoming shared file when the inherited folder is in the trash', async () => {
    const shared = source('shared.pdf');
    const importedId = '00000000-0000-7000-8000-000000000098';
    mockCreateInternalEntry.mockImplementation(async ({ folderId }) => {
      if (folderId === trashedFolderId) throw new Error('Folder is in the trash');
      return resolvedFile(importedId, shared.name);
    });
    function SharedDraft() {
      const workspace = useFileWorkspace(
        { defaultFolderId: trashedFolderId },
        { loadFolders: false },
      );
      return <Probe initialAttachments={[shared]} workspaceFolderId={workspace.activeFolderId} />;
    }
    await act(async () => {
      renderer = create(<SharedDraft />);
    });
    await act(flushPromises);

    expect(mockCreateInternalEntry).toHaveBeenCalledWith({
      mediaType: shared.mediaType,
      name: shared.name,
      uri: shared.uri,
    });
    expect(snapshot?.attachments).toEqual([
      expect.objectContaining({ fileEntryId: importedId, status: 'ready' }),
    ]);
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  it.each([
    { folder: 'active', targetFolderId: 'workspace-folder' },
    { folder: 'trashed', targetFolderId: null },
    { folder: 'lookup failed', targetFolderId: null },
  ])(
    'imports attachments while the default folder is loading ($folder)',
    async ({ folder, targetFolderId }) => {
      const waiting = deferred<string | null>();
      const resolveWorkspaceFolderId = () => waiting.promise;
      const picked = source('picked.pdf');
      const libraryFile = readyAttachment('00000000-0000-7000-8000-000000000060', 'library.pdf');
      const imported = resolvedFile('00000000-0000-7000-8000-000000000061', picked.name);
      const workspaceCopy = resolvedFile('00000000-0000-7000-8000-000000000062', libraryFile.name);
      mockCreateInternalEntry.mockResolvedValueOnce(imported);
      if (targetFolderId) mockPrepareWorkspaceAttachment.mockResolvedValueOnce(workspaceCopy);
      await act(async () => {
        renderer = create(
          <Probe initialAttachments={[]} resolveWorkspaceFolderId={resolveWorkspaceFolderId} />,
        );
      });

      await act(async () => snapshot?.addAttachments([picked, libraryFile]));
      expect(snapshot?.attachments.map(({ status }) => status)).toEqual(['importing', 'importing']);
      expect(mockCreateInternalEntry).not.toHaveBeenCalled();
      expect(mockPrepareWorkspaceAttachment).not.toHaveBeenCalled();

      await act(async () => {
        if (folder === 'lookup failed')
          waiting.reject(new Error('Could not load the default folder'));
        else waiting.resolve(targetFolderId);
      });

      expect(mockCreateInternalEntry).toHaveBeenCalledTimes(1);
      expect(mockCreateInternalEntry).toHaveBeenCalledWith({
        ...(targetFolderId ? { folderId: targetFolderId } : {}),
        mediaType: picked.mediaType,
        name: picked.name,
        uri: picked.uri,
      });
      if (targetFolderId) {
        expect(mockPrepareWorkspaceAttachment).toHaveBeenCalledWith({
          fileEntryId: libraryFile.fileEntryId,
          folderId: targetFolderId,
        });
      } else {
        expect(mockPrepareWorkspaceAttachment).not.toHaveBeenCalled();
        expect(snapshot?.attachments[1]).toEqual(libraryFile);
      }
      expect(snapshot?.attachments).toEqual([
        expect.objectContaining({ fileEntryId: imported.entry.id, status: 'ready' }),
        expect.objectContaining({
          fileEntryId: targetFolderId ? workspaceCopy.entry.id : libraryFile.fileEntryId,
          status: 'ready',
        }),
      ]);
      expect(mockToastShow).not.toHaveBeenCalled();
    },
  );

  it('uses managed entry metadata after importing a transient source', async () => {
    mockCreateInternalEntry.mockResolvedValue({
      ...resolvedFile('00000000-0000-7000-8000-000000000018', 'managed-name.md'),
      entry: {
        ...resolvedFile('00000000-0000-7000-8000-000000000018', 'managed-name.md').entry,
        mediaType: 'text/markdown',
      },
    });
    await renderHook();

    await act(async () => snapshot?.addAttachments([source('picker-name.pdf')]));
    await act(flushPromises);

    expect(snapshot?.attachments).toEqual([
      expect.objectContaining({
        fileEntryId: '00000000-0000-7000-8000-000000000018',
        mediaType: 'text/markdown',
        name: 'managed-name.md',
        status: 'ready',
      }),
    ]);
  });

  it('imports image formats before any send suitability check', async () => {
    mockCreateInternalEntry.mockImplementation(
      async ({ name, mediaType }: { name: string; mediaType: string }) => {
        const resolved = resolvedFile(
          name.endsWith('heic')
            ? '00000000-0000-7000-8000-000000000035'
            : '00000000-0000-7000-8000-000000000036',
          name,
        );
        return { ...resolved, entry: { ...resolved.entry, mediaType } };
      },
    );
    await renderHook([imageSource('initial.heic', 'image/heic')]);
    await act(async () => snapshot?.addAttachments([imageSource('file.avif', 'image/avif')]));
    await act(flushPromises);
    expect(snapshot?.attachments.map(({ name, status }) => ({ name, status }))).toEqual([
      { name: 'initial.heic', status: 'ready' },
      { name: 'file.avif', status: 'ready' },
    ]);
    expect(mockCreateInternalEntry).toHaveBeenCalledTimes(2);
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  it('does not let a removed import replace a newly added attachment with the same source id', async () => {
    const first = deferred<ReturnType<typeof resolvedFile>>();
    mockCreateInternalEntry
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(resolvedFile('00000000-0000-7000-8000-000000000038', 'same.pdf'));
    await renderHook();
    await act(async () => snapshot?.addAttachments([source('same.pdf')]));
    await act(async () => snapshot?.removeAttachment('source:same.pdf'));
    await act(async () => snapshot?.addAttachments([source('same.pdf')]));
    await act(async () => {
      first.resolve(resolvedFile('00000000-0000-7000-8000-000000000037', 'same.pdf'));
      await first.promise;
    });
    expect(snapshot?.attachments).toEqual([
      expect.objectContaining({
        fileEntryId: '00000000-0000-7000-8000-000000000038',
        status: 'ready',
      }),
    ]);
    expect(mockDeleteEntry).not.toHaveBeenCalled();
  });

  it('restarts a restored camera import with the same crop and adopts the resolved JPEG in order', async () => {
    const raw = {
      ...imageSource('raw-camera.jpg', 'image/jpeg'),
      crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 },
    };
    const existing = readyAttachment('00000000-0000-7000-8000-000000000051', 'existing.pdf');
    const first = deferred<ReturnType<typeof resolvedFile>>();
    const cropped = resolvedFile('00000000-0000-7000-8000-000000000052', 'Image.jpg', 'image/jpeg');
    mockCreateInternalEntry.mockReturnValueOnce(first.promise).mockResolvedValueOnce(cropped);
    await renderHook([existing]);

    await act(async () => snapshot?.addAttachments([raw]));
    const stashed = [...(snapshot?.attachments ?? [])];
    expect(stashed).toEqual([existing, { ...raw, status: 'importing' }]);

    await act(async () => snapshot?.clearAttachments());
    await act(async () => snapshot?.setAttachments(stashed));
    await act(async () => {
      first.resolve(resolvedFile('00000000-0000-7000-8000-000000000053', 'stale.jpg'));
      await first.promise;
    });

    const request = { crop: raw.crop, mediaType: raw.mediaType, name: raw.name, uri: raw.uri };
    expect(mockCreateInternalEntry.mock.calls).toEqual([[request], [request]]);
    expect(snapshot?.attachments).toEqual([
      existing,
      {
        fileEntryId: cropped.entry.id,
        id: raw.id,
        kind: 'image',
        mediaType: 'image/jpeg',
        name: cropped.entry.filename,
        size: cropped.entry.size,
        status: 'ready',
        uri: cropped.uri,
      },
    ]);
  });

  it('drops a failed camera crop and keeps the existing attachment', async () => {
    const existing = readyAttachment('00000000-0000-7000-8000-000000000054', 'existing.pdf');
    mockCreateInternalEntry.mockRejectedValueOnce(new Error('crop import failed'));
    await renderHook([existing]);
    await act(async () =>
      snapshot?.addAttachments([
        {
          ...imageSource('raw-camera.jpg', 'image/jpeg'),
          crop: { x: 0, y: 0, width: 0.5, height: 1 },
        },
      ]),
    );

    expect(snapshot?.attachments).toEqual([existing]);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.attachments.importFailed:1',
      variant: 'danger',
    });
  });

  it('restarts the import of a tile restored as still importing via setAttachments', async () => {
    const first = deferred<ReturnType<typeof resolvedFile>>();
    mockCreateInternalEntry
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(resolvedFile('00000000-0000-7000-8000-000000000041', 'slow.pdf'));
    await renderHook();
    await act(async () => snapshot?.addAttachments([source('slow.pdf')]));
    const stashed = [...(snapshot?.attachments ?? [])];
    expect(stashed).toEqual([expect.objectContaining({ name: 'slow.pdf', status: 'importing' })]);

    // The edit stash clears attachments and their import tokens, then restores them.
    await act(async () => snapshot?.clearAttachments());
    await act(async () => snapshot?.setAttachments(stashed));

    // The orphaned original completion is ignored; the restarted import resolves the tile.
    await act(async () => {
      first.resolve(resolvedFile('00000000-0000-7000-8000-000000000040', 'slow.pdf'));
      await first.promise;
    });
    await act(flushPromises);

    expect(mockCreateInternalEntry).toHaveBeenCalledTimes(2);
    expect(snapshot?.attachments).toEqual([
      expect.objectContaining({
        fileEntryId: '00000000-0000-7000-8000-000000000041',
        status: 'ready',
      }),
    ]);
  });

  it('restarts the import of a tile re-added as still importing via addAttachments', async () => {
    const first = deferred<ReturnType<typeof resolvedFile>>();
    mockCreateInternalEntry
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(resolvedFile('00000000-0000-7000-8000-000000000043', 'slow.pdf'));
    await renderHook();
    await act(async () => snapshot?.addAttachments([source('slow.pdf')]));
    const stashed = [...(snapshot?.attachments ?? [])];
    expect(stashed).toEqual([expect.objectContaining({ name: 'slow.pdf', status: 'importing' })]);

    await act(async () => snapshot?.clearAttachments());
    await act(async () => snapshot?.addAttachments(stashed));

    await act(async () => {
      first.resolve(resolvedFile('00000000-0000-7000-8000-000000000042', 'slow.pdf'));
      await first.promise;
    });
    await act(flushPromises);

    expect(mockCreateInternalEntry).toHaveBeenCalledTimes(2);
    expect(snapshot?.attachments).toEqual([
      expect.objectContaining({
        fileEntryId: '00000000-0000-7000-8000-000000000043',
        status: 'ready',
      }),
    ]);
  });
});

function Probe({
  initialAttachments,
  buffer,
  resolveWorkspaceFolderId,
  workspaceFolderId,
}: {
  buffer?: ComposerDraft;
  resolveWorkspaceFolderId?: () => Promise<string | null | undefined>;
  workspaceFolderId?: string | null;
  initialAttachments: readonly ComposerInitialAttachment[];
}) {
  const [draft] = useState(() => buffer ?? new ComposerDraft('', initialAttachments));
  const store = useManagedComposerAttachments(
    draft,
    undefined,
    workspaceFolderId,
    resolveWorkspaceFolderId,
  );

  useEffect(() => {
    snapshot = store;
  }, [store]);
  return null;
}

async function renderHook(initialAttachments: readonly ComposerInitialAttachment[] = []) {
  await act(async () => {
    renderer = create(<Probe initialAttachments={initialAttachments} />);
  });
}

function source(name: string): ComposerAttachmentSource {
  return {
    id: `source:${name}`,
    kind: 'file',
    mediaType: 'application/pdf',
    name,
    uri: `file:///source/${name}`,
  };
}

function imageSource(name: string, mediaType: string): ComposerAttachmentSource {
  return {
    id: `image:${name}`,
    kind: 'image',
    mediaType,
    name,
    uri: `file:///source/${name}`,
  };
}

function dropSource(name: string): ComposerAttachmentSource {
  return {
    id: `drop:${name}`,
    kind: 'image',
    mediaType: 'image/jpeg',
    name,
    uri: `file:///cache/ImageDropTarget/${name}`,
  };
}

function readyAttachment(entryId: FileEntryId, name: string): ComposerAttachmentReady {
  return {
    ...source(name),
    fileEntryId: entryId,
    status: 'ready',
    uri: `file:///managed/${name}`,
  };
}

function resolvedFile(entryId: FileEntryId, name: string, mediaType = 'application/pdf') {
  return {
    entry: FileEntrySchema.parse({
      createdAt: 1_754_611_200_000,
      filename: name,
      id: entryId,
      mediaType,
      provenance: 'imported',
      size: 128,
      updatedAt: 1_754_611_200_000,
    }),
    uri: `file:///managed/${name}`,
  };
}

function deferred<TValue>() {
  let resolve!: (value: TValue) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<TValue>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}
