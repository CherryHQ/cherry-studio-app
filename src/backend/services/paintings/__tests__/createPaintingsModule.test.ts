import { ResourceScopeCoordinator } from '@/backend/core/resources/ResourceScopeCoordinator';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { Database } from '@/backend/data/db/DbService';
import { FileAttachmentError } from '@/shared/contracts/fileAttachment';
import type { PaintingsModule } from '@/shared/contracts/paintings';
import { type FileEntry, type FileEntryId, FileEntrySchema } from '@/shared/data/types/file';
import type { Model } from '@/shared/data/types/model';
import { createUniqueModelId } from '@/shared/data/types/model';
import type { Painting } from '@/shared/data/types/painting';

import { createPaintingsModule, type PaintingsModuleDependencies } from '../createPaintingsModule';

const modelId = createUniqueModelId('openai', 'image-1');
const inputFileId = '00000000-0000-4000-8000-000000000001' as FileEntryId;
const existingFileId = '00000000-0000-4000-8000-000000000003' as FileEntryId;
const tx = { sentinel: 'tx' } as unknown as Database;

function painting(id: string, outputs: FileEntryId[] = []): Painting {
  return {
    annotations: null,
    boardId: 'board-1',
    brief: null,
    canvasW: null,
    canvasX: null,
    canvasY: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    files: { input: [inputFileId], output: outputs },
    groupId: null,
    id,
    kind: 'image',
    mode: 'edit',
    modelId,
    orderKey: id,
    params: {},
    prompt: 'draw',
    providerId: 'openai',
    status: outputs.length > 0 ? 'succeeded' : null,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function fileEntry(id: FileEntryId): FileEntry {
  return FileEntrySchema.parse({
    createdAt: 1,
    filename: 'image.png',
    id,
    mediaType: 'image/png',
    provenance: 'imported',
    size: 1,
    updatedAt: 1,
  });
}

function createSubject() {
  const dependencies: PaintingsModuleDependencies = {
    scopes: new ResourceScopeCoordinator(),
    db: {
      withWriteTx: jest.fn(async (fn) => fn(tx)),
    },
    files: {
      resolve: jest.fn(),
      prepareAttachments: jest.fn(async ({ fileEntryIds }) =>
        fileEntryIds.map((id) => ({
          entry: fileEntry(id),
          uri: 'file:///managed.png',
          report: { mode: 'image' as const, sourceTruncated: false, requestTruncated: false },
        })),
      ),
    },
    getModel: jest.fn(
      async () =>
        ({
          id: modelId,
          imageGeneration: { modes: { edit: { maxInputImages: 2, supports: {} } } },
        }) as Model,
    ),
    jobs: {
      cancelGenerate: jest.fn(async () => undefined),
      enqueueGenerateTx: jest.fn(async () => ({ id: 'job-1' })),
      listActiveGenerateTx: jest.fn(async () => []),
      findActiveGenerateTx: jest.fn(async () => null),
    },
    paintings: {
      createTx: jest.fn(async () => painting('painting-1')),
      resetForRetryTx: jest.fn(async (_tx: Database, id: string) => painting(id)),
    },
  };
  const backend: PaintingsModule = createPaintingsModule(dependencies);
  return { backend, dependencies };
}

const generationInput = {
  fileEntryIds: [inputFileId],
  mode: 'edit' as const,
  modelId,
  modelName: 'GPT Image 2',
  paramValues: {},
  prompt: ' draw ',
};

function signatureFor(
  paintingId: string | null = null,
  boardId: string | null = null,
  extra: {
    annotations?: unknown;
    brief?: string | null;
    kind?: string;
    slots?: Record<string, unknown> | null;
  } = {},
) {
  return JSON.stringify({
    annotations: extra.annotations ?? null,
    boardId,
    brief: extra.brief ?? null,
    images: [inputFileId],
    kind: extra.kind ?? 'image',
    mode: 'edit',
    modelId,
    paintingId,
    paramValues: {},
    prompt: 'draw',
    slots: extra.slots ?? null,
  });
}

const expectedSignature = signatureFor();

describe('createPaintingsModule', () => {
  it.each([undefined, 'painting-7'])(
    'rejects frozen generation before preparing inputs (paintingId: %s)',
    async (paintingId) => {
      const { backend, dependencies } = createSubject();
      const thaw = storageMutationGate.freeze();
      try {
        await expect(
          backend.startGeneration({ ...generationInput, paintingId }),
        ).rejects.toMatchObject({
          code: 'busy',
        });
        expect(dependencies.getModel).not.toHaveBeenCalled();
        expect(dependencies.files.prepareAttachments).not.toHaveBeenCalled();
        expect(dependencies.db.withWriteTx).not.toHaveBeenCalled();
      } finally {
        thaw();
      }
    },
  );

  it('does not queue a retry if storage froze while preparing attachments', async () => {
    const { backend, dependencies } = createSubject();
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const prepare = jest.mocked(dependencies.files.prepareAttachments);
    const prepareFiles = prepare.getMockImplementation()!;
    prepare.mockImplementationOnce(async (input) => {
      entered.resolve();
      await finish.promise;
      return prepareFiles(input);
    });
    const start = backend.startGeneration({ ...generationInput, paintingId: 'painting-7' });
    await entered.promise;
    const thaw = storageMutationGate.freeze();
    try {
      finish.resolve();
      await expect(start).rejects.toMatchObject({ code: 'busy' });
      expect(dependencies.db.withWriteTx).not.toHaveBeenCalled();
    } finally {
      thaw();
    }
  });

  it('rechecks storage after waiting in the write queue before touching a receipt', async () => {
    const { backend, dependencies } = createSubject();
    const queued = Promise.withResolvers<void>();
    const begin = Promise.withResolvers<void>();
    jest.mocked(dependencies.db.withWriteTx).mockImplementationOnce(async (operation) => {
      queued.resolve();
      await begin.promise;
      return operation(tx);
    });
    const start = backend.startGeneration(generationInput);
    await queued.promise;
    const thaw = storageMutationGate.freeze();
    try {
      begin.resolve();
      await expect(start).rejects.toMatchObject({ code: 'busy' });
      expect(dependencies.paintings.createTx).not.toHaveBeenCalled();
      expect(dependencies.jobs.enqueueGenerateTx).not.toHaveBeenCalled();
    } finally {
      thaw();
    }
  });

  it('creates the receipt and enqueues the job atomically inside one transaction', async () => {
    const { backend, dependencies } = createSubject();

    await expect(backend.startGeneration(generationInput)).resolves.toEqual({
      boardId: 'board-1',
      jobId: 'job-1',
      paintingId: 'painting-1',
    });

    expect(dependencies.paintings.createTx).toHaveBeenCalledWith(tx, {
      inputFileIds: [inputFileId],
      mode: 'edit',
      modelId,
      params: {},
      prompt: 'draw',
      providerId: 'openai',
    });
    expect(dependencies.jobs.enqueueGenerateTx).toHaveBeenCalledWith(
      tx,
      {
        boardId: 'board-1',
        images: [{ fileEntryId: inputFileId }],
        mode: 'edit',
        modelId,
        modelName: 'GPT Image 2',
        paintingId: 'painting-1',
        paramValues: {},
        prompt: 'draw',
        receiptUpdatedAt: '2026-01-01T00:00:00.000Z',
      },
      { idempotencyKey: expectedSignature },
    );
  });

  it('passes through images that already have a file entry without re-creating them', async () => {
    const { backend, dependencies } = createSubject();

    await backend.startGeneration({
      ...generationInput,
      fileEntryIds: [existingFileId],
    });

    expect(dependencies.paintings.createTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ inputFileIds: [existingFileId] }),
    );
  });

  it('returns the active job on an idempotency hit without creating another receipt', async () => {
    const { backend, dependencies } = createSubject();
    jest
      .mocked(dependencies.jobs.findActiveGenerateTx)
      .mockResolvedValue({ id: 'job-9', input: { paintingId: 'painting-9', boardId: 'board-9' } });

    await expect(backend.startGeneration(generationInput)).resolves.toEqual({
      boardId: 'board-9',
      jobId: 'job-9',
      paintingId: 'painting-9',
    });

    expect(dependencies.jobs.findActiveGenerateTx).toHaveBeenCalledWith(tx, expectedSignature);
    expect(dependencies.paintings.createTx).not.toHaveBeenCalled();
    expect(dependencies.jobs.enqueueGenerateTx).not.toHaveBeenCalled();
  });

  it('reuses the interrupted receipt when a paintingId is supplied instead of minting a new one', async () => {
    const { backend, dependencies } = createSubject();

    await expect(
      backend.startGeneration({ ...generationInput, paintingId: 'painting-7' }),
    ).resolves.toEqual({ boardId: 'board-1', jobId: 'job-1', paintingId: 'painting-7' });

    expect(dependencies.paintings.createTx).not.toHaveBeenCalled();
    expect(dependencies.paintings.resetForRetryTx).toHaveBeenCalledWith(tx, 'painting-7', {
      inputFileIds: [inputFileId],
      mode: 'edit',
      modelId,
      params: {},
      prompt: 'draw',
      providerId: 'openai',
    });
    expect(dependencies.jobs.enqueueGenerateTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ paintingId: 'painting-7' }),
      { idempotencyKey: signatureFor('painting-7') },
    );
  });

  it('grows the named board and keeps the human brief beside the model prompt', async () => {
    const { backend, dependencies } = createSubject();

    await backend.startGeneration({
      ...generationInput,
      boardId: 'board-1',
      brief: 'Make the hat red',
    });

    expect(dependencies.paintings.createTx).toHaveBeenCalledWith(tx, {
      boardId: 'board-1',
      brief: 'Make the hat red',
      inputFileIds: [inputFileId],
      mode: 'edit',
      modelId,
      params: {},
      prompt: 'draw',
      providerId: 'openai',
    });
    expect(dependencies.jobs.findActiveGenerateTx).toHaveBeenCalledWith(
      tx,
      signatureFor(null, 'board-1', { brief: 'Make the hat red' }),
    );
  });

  it('rejects retrying a paintingId that already has an active job under another signature', async () => {
    const { backend, dependencies } = createSubject();
    jest
      .mocked(dependencies.jobs.listActiveGenerateTx)
      .mockResolvedValue([
        { input: null },
        { input: { paintingId: 'another', boardId: 'board-1' } },
        { input: { paintingId: 'painting-7', boardId: 'board-1' } },
      ]);

    await expect(
      backend.startGeneration({ ...generationInput, paintingId: 'painting-7' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    expect(dependencies.jobs.listActiveGenerateTx).toHaveBeenCalledWith(tx);
    expect(dependencies.paintings.resetForRetryTx).not.toHaveBeenCalled();
    expect(dependencies.jobs.enqueueGenerateTx).not.toHaveBeenCalled();
  });

  it('produces distinct idempotency signatures for distinct kind or slots', async () => {
    const { backend, dependencies } = createSubject();

    await backend.startGeneration(generationInput);
    await backend.startGeneration({ ...generationInput, kind: 'video' });
    await backend.startGeneration({
      ...generationInput,
      slots: { firstFrame: inputFileId },
    });

    const keys = jest
      .mocked(dependencies.jobs.findActiveGenerateTx)
      .mock.calls.map(([, idempotencyKey]) => idempotencyKey);
    expect(new Set(keys).size).toBe(3);
  });

  it('keeps a retry and a fresh generation on distinct idempotency keys', async () => {
    const { backend, dependencies } = createSubject();

    await backend.startGeneration(generationInput);
    await backend.startGeneration({ ...generationInput, paintingId: 'painting-7' });

    const keys = jest
      .mocked(dependencies.jobs.findActiveGenerateTx)
      .mock.calls.map(([, idempotencyKey]) => idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it('propagates a receipt failure without enqueueing a job', async () => {
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.paintings.createTx).mockRejectedValue(new Error('database failed'));

    await expect(backend.startGeneration(generationInput)).rejects.toThrow('database failed');
    expect(dependencies.jobs.enqueueGenerateTx).not.toHaveBeenCalled();
  });

  it('rejects admission while a parent board deletion is draining another operation', async () => {
    const { backend, dependencies } = createSubject();
    const scopes = dependencies.scopes as ResourceScopeCoordinator;
    let finish!: () => void;
    const settled = new Promise<void>((resolve) => {
      finish = resolve;
    });
    scopes.register({
      kind: 'painting.generate',
      scopes: [{ id: 'board-1', kind: 'painting-board' }],
      settled,
      cancel() {},
    });
    const remove = jest.fn(async () => undefined);
    const deletion = scopes.delete([{ id: 'board-1', kind: 'painting-board' }], remove);
    try {
      await expect(
        backend.startGeneration({ ...generationInput, boardId: 'board-1' }),
      ).rejects.toMatchObject({ name: 'ScopeFencedError' });
      expect(dependencies.jobs.enqueueGenerateTx).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    } finally {
      finish();
      await deletion;
    }
  });

  it('drains an admission transaction before deleting its board', async () => {
    const { backend, dependencies } = createSubject();
    const scopes = dependencies.scopes as ResourceScopeCoordinator;
    let entered!: () => void;
    const enqueueEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let finish!: () => void;
    const enqueuePending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const trace: string[] = [];
    jest.mocked(dependencies.db.withWriteTx).mockImplementation(async (operation) => {
      try {
        return await operation(tx);
      } catch (error) {
        trace.push('rollback');
        throw error;
      }
    });
    jest.mocked(dependencies.jobs.enqueueGenerateTx).mockImplementation(async () => {
      entered();
      await enqueuePending;
      return { id: 'job-1' };
    });
    const admission = backend.startGeneration({ ...generationInput, boardId: 'board-1' });
    const rejected = expect(admission).rejects.toThrow('resource-deleted');
    await enqueueEntered;
    const deletion = scopes.delete([{ id: 'board-1', kind: 'painting-board' }], async () => {
      trace.push('delete');
    });
    expect(trace).toEqual([]);
    finish();
    await Promise.all([rejected, deletion]);
    expect(trace).toEqual(['rollback', 'delete']);
  });

  it('propagates an enqueue failure out of the transaction', async () => {
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.jobs.enqueueGenerateTx).mockRejectedValue(new Error('enqueue failed'));

    await expect(backend.startGeneration(generationInput)).rejects.toThrow('enqueue failed');
    const scopes = dependencies.scopes as ResourceScopeCoordinator;
    expect(scopes.listActive({ id: 'painting-1', kind: 'painting' })).toEqual([]);
    expect(scopes.listActive({ id: 'board-1', kind: 'painting-board' })).toEqual([]);
  });

  it('rejects an unavailable library reference before opening a write transaction', async () => {
    const { backend, dependencies } = createSubject();
    jest
      .mocked(dependencies.files.prepareAttachments)
      .mockRejectedValue(
        new FileAttachmentError({ code: 'unavailable', fileEntryId: inputFileId }),
      );
    await expect(backend.startGeneration(generationInput)).rejects.toMatchObject({
      issue: { code: 'unavailable' },
    });
    expect(dependencies.db.withWriteTx).not.toHaveBeenCalled();
  });

  it('uses stored model capabilities and passes the authoritative reference limit', async () => {
    const { backend, dependencies } = createSubject();
    await backend.startGeneration(generationInput);
    expect(dependencies.files.prepareAttachments).toHaveBeenCalledWith({
      fileEntryIds: [inputFileId],
      target: { purpose: 'painting', acceptsImages: true, maxImages: 2 },
    });
    jest.mocked(dependencies.getModel).mockResolvedValue(null);
    await expect(backend.startGeneration(generationInput)).rejects.toMatchObject({
      issue: { code: 'model-unavailable' },
    });
    expect(dependencies.db.withWriteTx).toHaveBeenCalledTimes(1);
  });

  it('enqueues reference-image generation with the generate mode and its own image limit', async () => {
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.getModel).mockResolvedValue({
      id: modelId,
      inputModalities: ['text', 'image'],
      imageGeneration: { modes: { generate: { maxInputImages: 3, supports: {} } } },
    } as Model);

    await backend.startGeneration({ ...generationInput, mode: 'generate' });

    expect(dependencies.files.prepareAttachments).toHaveBeenCalledWith({
      fileEntryIds: [inputFileId],
      target: { purpose: 'painting', acceptsImages: true, maxImages: 3 },
    });
    expect(dependencies.jobs.enqueueGenerateTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        mode: 'generate',
        images: [{ fileEntryId: inputFileId }],
      }),
      expect.anything(),
    );
  });

  it('resolves and persists the generate mode when retrying a migrated receipt with a reference image', async () => {
    const { backend, dependencies } = createSubject();
    jest.mocked(dependencies.getModel).mockResolvedValue({
      id: modelId,
      inputModalities: ['text', 'image'],
      imageGeneration: { modes: { generate: { maxInputImages: 3, supports: {} } } },
    } as Model);

    await expect(
      backend.startGeneration({
        ...generationInput,
        fileEntryIds: [inputFileId],
        mode: undefined,
        paintingId: 'painting-7',
      }),
    ).resolves.toEqual({ boardId: 'board-1', jobId: 'job-1', paintingId: 'painting-7' });

    expect(dependencies.paintings.createTx).not.toHaveBeenCalled();
    expect(dependencies.paintings.resetForRetryTx).toHaveBeenCalledWith(
      tx,
      'painting-7',
      expect.objectContaining({ inputFileIds: [inputFileId], mode: 'generate' }),
    );
    expect(dependencies.jobs.enqueueGenerateTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        images: [{ fileEntryId: inputFileId }],
        mode: 'generate',
        paintingId: 'painting-7',
      }),
      { idempotencyKey: expect.stringContaining('"mode":"generate"') },
    );
  });

  it('rejects a stale mode before creating a painting receipt', async () => {
    const { backend, dependencies } = createSubject();
    await expect(
      backend.startGeneration({ ...generationInput, mode: 'generate' }),
    ).rejects.toMatchObject({
      issue: { code: 'mode-changed' },
    });
    expect(dependencies.db.withWriteTx).not.toHaveBeenCalled();
  });

  it('delegates cancellation to the job port', async () => {
    const { backend, dependencies } = createSubject();

    await backend.cancelGeneration('job-1');

    expect(dependencies.jobs.cancelGenerate).toHaveBeenCalledWith('job-1');
  });

  it('rejects unsupported parameters before creating or resetting a receipt', async () => {
    const { backend, dependencies } = createSubject();
    await expect(
      backend.startGeneration({
        ...generationInput,
        paintingId: 'painting-7',
        paramValues: { quality: 'high' },
      }),
    ).rejects.toMatchObject({ issue: { code: 'invalid-parameters' } });
    expect(dependencies.db.withWriteTx).not.toHaveBeenCalled();
    expect(dependencies.jobs.enqueueGenerateTx).not.toHaveBeenCalled();
  });
});
