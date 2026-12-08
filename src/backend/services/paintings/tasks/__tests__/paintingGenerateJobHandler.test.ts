import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { loggerService } from '@logger';
import Constants from 'expo-constants';

import { uninstallTestHost } from '@/backend/core/application/testHost';
import { FileEntryService } from '@/backend/data/services/FileEntryService';
import { FileLibraryService } from '@/backend/data/services/FileLibraryService';
import { createTestRuntime, type TestRuntime } from '@/backend/services/jobs/__tests__/_helpers';
import { jobHandlerEntry } from '@/backend/services/jobs/JobHandlerRegistry';
import { JobHandlerTimeoutError } from '@/backend/services/jobs/JobRuntime';
import type { JobContext } from '@/backend/services/jobs/types';
import { KeepAliveInterruptionError } from '@/backend/services/keepAlive/KeepAliveInterruptionError';
import { AiRequestError } from '@/shared/contracts/aiFailure';
import { FileAttachmentError } from '@/shared/contracts/fileAttachment';
import { type FileEntry, type FileEntryId, FileEntrySchema } from '@/shared/data/types/file';
import { createUniqueModelId } from '@/shared/data/types/model';
import type { Painting } from '@/shared/data/types/painting';

import {
  createPaintingGenerateJobHandler,
  type PaintingGenerateJobDependencies,
  type PaintingGenerateJobInput,
} from '../paintingGenerateJobHandler';

jest.mock('expo-constants', () => ({
  ...jest.requireActual('expo-constants'),
  __esModule: true,
  default: { executionEnvironment: 'bare', expoConfig: { scheme: 'cherrystudio' } },
}));

afterEach(() => {
  Constants.expoConfig!.scheme = 'cherrystudio';
});

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const modelId = createUniqueModelId('openai', 'image-1');
const inputFileId = '00000000-0000-4000-8000-000000000001' as FileEntryId;
const outputFileId = '00000000-0000-4000-8000-000000000002' as FileEntryId;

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
    mode: 'generate',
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
    provenance: 'generated',
    size: 1,
    updatedAt: 1,
  });
}

function createScreenAwake() {
  return { acquire: jest.fn((_tag: string) => ({ release: jest.fn() })) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createDependencies(): PaintingGenerateJobDependencies & {
  screenAwake: ReturnType<typeof createScreenAwake>;
} {
  return {
    screenAwake: createScreenAwake(),
    ai: {
      generateImage: jest.fn(async () => ({
        images: [{ base64: 'aW1hZ2U=', mediaType: 'image/png' }],
      })),
    },
    paintings: {
      getById: jest.fn(async (id) => painting(id)),
      markTerminalStatus: jest.fn(async () => undefined),
      replaceOutputs: jest.fn(async () => painting('painting-1', [outputFileId])),
    },
    storage: {
      createInternalEntry: jest.fn(async () => fileEntry(outputFileId)),
      discard: jest.fn(async () => undefined),
      getUri: jest.fn(() => 'file:///output.png'),
      resolve: jest.fn(async (id) => ({ entry: fileEntry(id), uri: 'file:///picked.png' })),
      readDataUrl: jest.fn(async () => 'data:image/png;base64,aW1hZ2U='),
    },
  };
}

const jobInput: PaintingGenerateJobInput = {
  boardId: 'board-1',
  images: [{ fileEntryId: inputFileId }],
  mode: 'generate',
  modelId,
  modelName: 'GPT Image 2',
  paintingId: 'painting-1',
  paramValues: {},
  prompt: 'draw',
  receiptUpdatedAt: '2026-01-01T00:00:00.000Z',
};

function createContext(
  overrides: Partial<JobContext<PaintingGenerateJobInput>> = {},
): JobContext<PaintingGenerateJobInput> {
  return {
    attempt: 0,
    input: jobInput,
    jobId: 'job-1',
    logger: loggerService.withContext('PaintingGenerateTest'),
    metadata: {},
    parentId: null,
    patchMetadata: async () => undefined,
    reportProgress: () => undefined,
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe('createPaintingGenerateJobHandler', () => {
  it.each(['success', 'rejection'])(
    'holds one screen-awake lease during generation and releases on provider %s',
    async (outcome) => {
      const dependencies = createDependencies();
      const started = deferred<void>();
      const provider = deferred<Awaited<ReturnType<typeof dependencies.ai.generateImage>>>();
      jest.mocked(dependencies.ai.generateImage).mockImplementationOnce(() => {
        started.resolve();
        return provider.promise;
      });
      expect(dependencies.screenAwake.acquire).not.toHaveBeenCalled();
      jest.mocked(dependencies.paintings.getById).mockImplementationOnce(async (id) => {
        expect(dependencies.screenAwake.acquire).toHaveBeenCalledTimes(1);
        return painting(id);
      });
      const execution = createPaintingGenerateJobHandler(dependencies).execute(createContext());
      await started.promise;
      expect(dependencies.screenAwake.acquire).toHaveBeenCalledTimes(1);
      expect(dependencies.screenAwake.acquire).toHaveBeenCalledWith('painting.generate');
      const { release } = dependencies.screenAwake.acquire.mock.results[0]!.value;
      expect(release).not.toHaveBeenCalled();

      if (outcome === 'success') {
        provider.resolve({ images: [{ base64: 'aW1hZ2U=', mediaType: 'image/png' }] });
        await expect(execution).resolves.toHaveProperty('outputs');
      } else {
        provider.reject(new Error('provider down'));
        await expect(execution).rejects.toThrow('provider down');
      }
      expect(release).toHaveBeenCalledTimes(1);
    },
  );

  it('releases on abort before an uncooperative provider settles and isolates a new attempt', async () => {
    const dependencies = createDependencies();
    const firstStarted = deferred<void>();
    const nextStarted = deferred<void>();
    const firstProvider = deferred<Awaited<ReturnType<typeof dependencies.ai.generateImage>>>();
    const nextProvider = deferred<Awaited<ReturnType<typeof dependencies.ai.generateImage>>>();
    jest
      .mocked(dependencies.ai.generateImage)
      .mockImplementationOnce(() => {
        firstStarted.resolve();
        return firstProvider.promise;
      })
      .mockImplementationOnce(() => {
        nextStarted.resolve();
        return nextProvider.promise;
      });
    const handler = createPaintingGenerateJobHandler(dependencies);
    const controller = new AbortController();
    const first = handler.execute(createContext({ signal: controller.signal }));
    const firstRejection = expect(first).rejects.toThrow('cancelled');
    await firstStarted.promise;
    const firstLease = dependencies.screenAwake.acquire.mock.results[0]!.value;
    controller.abort(new Error('cancelled'));
    expect(firstLease.release).toHaveBeenCalledTimes(1);

    const next = handler.execute(createContext({ attempt: 1 }));
    await nextStarted.promise;
    expect(dependencies.screenAwake.acquire).toHaveBeenCalledTimes(2);
    const nextLease = dependencies.screenAwake.acquire.mock.results[1]!.value;
    expect(nextLease).not.toBe(firstLease);
    expect(nextLease.release).not.toHaveBeenCalled();
    firstProvider.resolve({ images: [{ base64: 'late', mediaType: 'image/png' }] });
    await firstRejection;
    expect(firstLease.release).toHaveBeenCalledTimes(1);
    expect(nextLease.release).not.toHaveBeenCalled();
    nextProvider.resolve({ images: [{ base64: 'aW1hZ2U=', mediaType: 'image/png' }] });
    await next;
    expect(nextLease.release).toHaveBeenCalledTimes(1);
  });

  it('generates, persists outputs onto the receipt, and returns the result', async () => {
    const dependencies = createDependencies();
    const handler = createPaintingGenerateJobHandler(dependencies);

    await expect(handler.execute(createContext())).resolves.toEqual({
      outputs: [
        {
          fileEntryId: outputFileId,
          mediaType: 'image/png',
          name: 'image.png',
          size: 1,
          uri: 'file:///output.png',
        },
      ],
      painting: painting('painting-1', [outputFileId]),
    });

    expect(dependencies.storage.readDataUrl).toHaveBeenCalledWith(
      'file:///picked.png',
      'image/png',
      expect.any(AbortSignal),
    );
    expect(dependencies.ai.generateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        inputImages: ['data:image/png;base64,aW1hZ2U='],
        prompt: 'draw',
        uniqueModelId: modelId,
      }),
    );
    expect(dependencies.storage.createInternalEntry).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'draw.png', provenance: 'generated', source: 'base64' }),
    );
    expect(dependencies.paintings.replaceOutputs).toHaveBeenCalledWith(
      'painting-1',
      [outputFileId],
      expect.any(AbortSignal),
      '2026-01-01T00:00:00.000Z',
    );
  });

  it('does not read or send an input that became unavailable before execution', async () => {
    const dependencies = createDependencies();
    jest.mocked(dependencies.storage.resolve).mockResolvedValue(null);
    const handler = createPaintingGenerateJobHandler(dependencies);

    await expect(handler.execute(createContext())).rejects.toBeInstanceOf(FileAttachmentError);
    expect(dependencies.storage.readDataUrl).not.toHaveBeenCalled();
    expect(dependencies.ai.generateImage).not.toHaveBeenCalled();
  });

  it('does not execute after the owning receipt was deleted in a previous process', async () => {
    const dependencies = createDependencies();
    jest.mocked(dependencies.paintings.getById).mockRejectedValue(new Error('Painting not found'));
    await expect(
      createPaintingGenerateJobHandler(dependencies).execute(createContext()),
    ).rejects.toThrow('Painting not found');
    expect(dependencies.storage.readDataUrl).not.toHaveBeenCalled();
    expect(dependencies.ai.generateImage).not.toHaveBeenCalled();
  });

  it('preserves safe provider diagnostics in the job failure envelope', async () => {
    const dependencies = createDependencies();
    const failure = {
      version: 1 as const,
      reasonCode: 'network' as const,
      source: { layer: 'provider' as const, name: 'TypeError' },
      context: { providerId: 'openai', modelId: 'image-1' },
    };
    jest
      .mocked(dependencies.ai.generateImage)
      .mockRejectedValue(new AiRequestError({ message: 'fetch failed', retryable: true, failure }));
    const handler = createPaintingGenerateJobHandler(dependencies);
    await expect(handler.execute(createContext())).rejects.toMatchObject({
      error: { message: 'fetch failed', retryable: true, params: { failure } },
    });
    expect(dependencies.storage.createInternalEntry).not.toHaveBeenCalled();
    expect(dependencies.paintings.markTerminalStatus).not.toHaveBeenCalled();
  });

  it('fails with granular parse diagnostics when the provider returns no image and never auto-retries', async () => {
    const dependencies = createDependencies();
    const failure = {
      version: 1,
      reasonCode: 'parse',
      source: { layer: 'provider', code: 'invalid_response' },
      context: { stage: 'poll', taskId: 'task_123' },
    } as const;
    jest.mocked(dependencies.ai.generateImage).mockRejectedValue(
      new AiRequestError({
        message: 'Image response contained no usable image data',
        retryable: false,
        failure,
      }),
    );
    const handler = createPaintingGenerateJobHandler(dependencies);

    expect(handler.defaultRetryPolicy?.maxAttempts).toBe(1);
    await expect(handler.execute(createContext())).rejects.toMatchObject({
      message: expect.stringMatching(/no usable image/i),
      error: {
        retryable: false,
        params: {
          failure,
        },
      },
    });
  });

  it('discards files that finish saving after the attempt was cancelled instead of replacing retry outputs', async () => {
    const dependencies = createDependencies();
    const controller = new AbortController();
    const timeout = new Error('Job timed out');
    jest.mocked(dependencies.storage.createInternalEntry).mockImplementationOnce(async () => {
      controller.abort(timeout);
      return fileEntry(outputFileId);
    });
    const handler = createPaintingGenerateJobHandler(dependencies);

    await expect(handler.execute(createContext({ signal: controller.signal }))).rejects.toBe(
      timeout,
    );
    expect(dependencies.paintings.replaceOutputs).not.toHaveBeenCalled();
    expect(dependencies.storage.discard).toHaveBeenCalledWith([fileEntry(outputFileId)]);
  });

  it('discards created outputs when output reference persistence fails', async () => {
    const dependencies = createDependencies();
    jest
      .mocked(dependencies.paintings.replaceOutputs)
      .mockRejectedValue(new Error('database failed'));
    const handler = createPaintingGenerateJobHandler(dependencies);

    await expect(handler.execute(createContext())).rejects.toThrow('database failed');
    expect(dependencies.storage.discard).toHaveBeenCalledWith([
      expect.objectContaining({ id: outputFileId }),
    ]);
  });

  it('preserves the original persistence error when compensating discard also fails', async () => {
    const dependencies = createDependencies();
    const persistenceError = new Error('database failed');
    jest.mocked(dependencies.paintings.replaceOutputs).mockRejectedValue(persistenceError);
    jest.mocked(dependencies.storage.discard).mockRejectedValue(new Error('discard failed'));
    const handler = createPaintingGenerateJobHandler(dependencies);

    await expect(handler.execute(createContext())).rejects.toBe(persistenceError);
    expect(dependencies.storage.discard).toHaveBeenCalledWith([
      expect.objectContaining({ id: outputFileId }),
    ]);
  });

  it('keeps referenced outputs when their URI cannot be resolved', async () => {
    const dependencies = createDependencies();
    jest.mocked(dependencies.storage.getUri).mockReturnValue(undefined);
    const handler = createPaintingGenerateJobHandler(dependencies);

    await expect(handler.execute(createContext())).rejects.toThrow(
      `Generated painting file is unavailable: ${outputFileId}`,
    );
    expect(dependencies.storage.discard).not.toHaveBeenCalled();
  });

  it('rethrows the abort reason instead of generating once the signal fires', async () => {
    const dependencies = createDependencies();
    const controller = new AbortController();
    controller.abort(new Error('Job cancelled: user'));
    const handler = createPaintingGenerateJobHandler(dependencies);

    await expect(handler.execute(createContext({ signal: controller.signal }))).rejects.toThrow(
      'Job cancelled: user',
    );
    expect(dependencies.ai.generateImage).not.toHaveBeenCalled();
    expect(dependencies.screenAwake.acquire).not.toHaveBeenCalled();
    expect(dependencies.paintings.markTerminalStatus).not.toHaveBeenCalled();
  });

  it('persists terminal painting status via onSettled and ignores completed jobs', async () => {
    const dependencies = createDependencies();
    const handler = createPaintingGenerateJobHandler(dependencies);

    await handler.onSettled?.({
      attempt: 0,
      error: null,
      input: jobInput,
      jobId: 'job-1',
      metadata: {},
      output: undefined,
      parentId: null,
      status: 'completed',
      type: 'painting.generate',
    });
    expect(dependencies.paintings.markTerminalStatus).not.toHaveBeenCalled();

    await handler.onSettled?.({
      attempt: 0,
      error: { code: 'HANDLER_THREW', message: 'boom', retryable: false },
      input: jobInput,
      jobId: 'job-1',
      metadata: {},
      parentId: null,
      status: 'failed',
      type: 'painting.generate',
    });
    expect(dependencies.paintings.markTerminalStatus).toHaveBeenNthCalledWith(
      1,
      'painting-1',
      'failed',
      '2026-01-01T00:00:00.000Z',
    );

    await handler.onSettled?.({
      attempt: 0,
      error: { code: 'CANCELLED', message: 'user cancel', retryable: false },
      input: jobInput,
      jobId: 'job-1',
      metadata: {},
      parentId: null,
      status: 'cancelled',
      type: 'painting.generate',
    });
    expect(dependencies.paintings.markTerminalStatus).toHaveBeenNthCalledWith(
      2,
      'painting-1',
      'canceled',
      '2026-01-01T00:00:00.000Z',
    );
  });

  describe('background activity session', () => {
    function createSessionDependencies() {
      const dependencies = createDependencies();
      dependencies.translate = (key) =>
        ({
          'backgroundActivity.cancelled': '已取消',
          'backgroundActivity.completed': '已完成',
          'painting.backgroundActivity.failed': '生成失败',
          'painting.backgroundActivity.title': '绘图',
        })[key] ?? key;
      const sessions: { cancel: jest.Mock; finish: jest.Mock; update: jest.Mock }[] = [];
      const startSession = jest.fn((_input: unknown) => {
        const session = {
          cancel: jest.fn(),
          finish: jest.fn(),
          update: jest.fn(),
        };
        sessions.push(session);
        return session;
      });
      dependencies.activities = { startSession };
      return { dependencies, sessions, startSession };
    }

    it.each(['cherrystudio', 'cherrystudio-dev', 'cherrystudio-preview'])(
      'opens and finishes a painting activity with the current app scheme %s',
      async (scheme) => {
        Constants.expoConfig!.scheme = scheme;
        const { dependencies, sessions, startSession } = createSessionDependencies();
        const handler = createPaintingGenerateJobHandler(dependencies);

        expect(handler.executionClass).toBe('user-continued');
        expect(handler.continuedProcessing?.(jobInput)).toEqual({
          deepLinkUrl: `${scheme}://paintings?paintingId=painting-1`,
          title: jobInput.modelName,
          subtitle: expect.any(String),
        });
        await handler.execute(createContext());

        expect(startSession).toHaveBeenCalledWith(
          expect.objectContaining({
            deepLinkUrl: `${scheme}://paintings?paintingId=painting-1`,
            keepAlive: false,
            props: expect.objectContaining({
              attribution: 'GPT Image 2',
              compactIcon: 'paintbrush',
              icon: 'paintbrush',
              phase: 'generating',
              preview: 'draw',
              title: '绘图',
            }),
            tag: 'painting.generate',
          }),
        );
        const activityInput = startSession.mock.calls[0]?.[0] as { props: unknown } | undefined;
        expect(activityInput?.props).not.toHaveProperty('compactLabel');
        expect(sessions[0]?.finish).toHaveBeenCalledWith(
          expect.objectContaining({
            compactIcon: 'paintbrush',
            compactLabel: '已完成',
            icon: 'check-circle',
            phase: 'completed',
          }),
        );
      },
    );

    it.each(['completed', 'failed'])(
      'keeps execution pending until the %s notification has been delivered',
      async (outcome) => {
        const dependencies = createDependencies();
        if (outcome === 'failed') {
          jest.mocked(dependencies.ai.generateImage).mockRejectedValue(new Error('provider down'));
        }
        let deliver!: () => void;
        const delivery = new Promise<void>((resolve) => {
          deliver = resolve;
        });
        let beginDelivery!: () => void;
        const delivering = new Promise<void>((resolve) => {
          beginDelivery = resolve;
        });
        dependencies.activities = {
          startSession: () => ({
            cancel() {},
            update() {},
            finish() {
              beginDelivery();
              return delivery;
            },
          }),
        };
        const execution = createPaintingGenerateJobHandler(dependencies).execute(createContext());
        const settled = jest.fn();
        void execution.then(settled, settled);
        await delivering;
        await Promise.resolve();
        expect(settled).not.toHaveBeenCalled();
        const { release } = dependencies.screenAwake.acquire.mock.results[0]!.value;
        expect(release).toHaveBeenCalledTimes(1);
        deliver();
        if (outcome === 'failed') await expect(execution).rejects.toThrow('provider down');
        else await expect(execution).resolves.toHaveProperty('outputs');
        expect(release).toHaveBeenCalledTimes(1);
      },
    );

    it('finishes the session as failed when generation throws', async () => {
      const { dependencies, sessions } = createSessionDependencies();
      jest.mocked(dependencies.ai.generateImage).mockRejectedValue(new Error('provider down'));
      const handler = createPaintingGenerateJobHandler(dependencies);

      await expect(handler.execute(createContext())).rejects.toThrow('provider down');
      expect(sessions[0]?.finish).toHaveBeenCalledWith(
        expect.objectContaining({
          compactLabel: '生成失败',
          icon: 'warning-triangle',
          phase: 'failed',
        }),
      );
    });

    it('finishes system interruption as failure so the background notification is not suppressed', async () => {
      const { dependencies, sessions } = createSessionDependencies();
      const controller = new AbortController();
      const reason = new KeepAliveInterruptionError('service-stopped');
      controller.abort(reason);
      const handler = createPaintingGenerateJobHandler(dependencies);

      await expect(handler.execute(createContext({ signal: controller.signal }))).rejects.toThrow(
        reason,
      );
      expect(sessions[0]?.finish).toHaveBeenCalledWith(
        expect.objectContaining({ phase: 'failed' }),
      );
    });

    it('finishes the session as cancelled when the signal aborted', async () => {
      const { dependencies, sessions } = createSessionDependencies();
      const controller = new AbortController();
      controller.abort(new Error('Job cancelled: user'));
      const handler = createPaintingGenerateJobHandler(dependencies);

      await expect(handler.execute(createContext({ signal: controller.signal }))).rejects.toThrow(
        'Job cancelled: user',
      );
      expect(sessions[0]?.finish).toHaveBeenCalledWith(
        expect.objectContaining({ compactLabel: '已取消', icon: 'x-circle', phase: 'cancelled' }),
      );
    });

    it('finishes a handler timeout abort as failed rather than cancelled', async () => {
      const { dependencies, sessions } = createSessionDependencies();
      const controller = new AbortController();
      const timeoutError = new JobHandlerTimeoutError();
      controller.abort(timeoutError);
      const handler = createPaintingGenerateJobHandler(dependencies);

      await expect(handler.execute(createContext({ signal: controller.signal }))).rejects.toBe(
        timeoutError,
      );
      expect(sessions[0]?.finish).toHaveBeenCalledWith(
        expect.objectContaining({
          compactLabel: '生成失败',
          icon: 'warning-triangle',
          phase: 'failed',
        }),
      );
    });
  });

  describe('through the job runtime', () => {
    let sqlite: DatabaseSync | undefined;
    let ctx: TestRuntime | undefined;

    afterEach(async () => {
      await ctx?.runtime._doStop();
      await uninstallTestHost();
      sqlite?.close();
      ctx = undefined;
      sqlite = undefined;
    });

    it('rejects a queued child of a sealed board before provider or file I/O', async () => {
      const dependencies = createDependencies();
      sqlite = new DatabaseSync(':memory:');
      ctx = await createTestRuntime(sqlite, [
        jobHandlerEntry('painting.generate', createPaintingGenerateJobHandler(dependencies)),
      ]);
      await ctx.scopes.delete([{ id: jobInput.boardId, kind: 'painting-board' }], async () => {});
      const handle = await ctx.runtime.enqueue('painting.generate', jobInput);
      expect((await handle.finished).status).toBe('cancelled');
      expect(dependencies.ai.generateImage).not.toHaveBeenCalled();
      expect(dependencies.storage.readDataUrl).not.toHaveBeenCalled();
      expect(dependencies.paintings.replaceOutputs).not.toHaveBeenCalled();
      expect(dependencies.screenAwake.acquire).not.toHaveBeenCalled();
    });

    it('marks a queued pending job canceled via onSettled when cancelled before execute starts', async () => {
      const dependencies = createDependencies();
      let startedCount = 0;
      const bothStarted = deferred<void>();
      const releaseRunning = deferred<void>();
      const settledCalled = deferred<void>();
      jest.mocked(dependencies.ai.generateImage).mockImplementation(async () => {
        startedCount += 1;
        if (startedCount === 2) bothStarted.resolve();
        await releaseRunning.promise;
        return { images: [{ base64: 'aW1hZ2U=', mediaType: 'image/png' }] };
      });
      jest
        .mocked(dependencies.paintings.markTerminalStatus)
        .mockImplementationOnce(async () => settledCalled.resolve());
      sqlite = new DatabaseSync(':memory:');
      ctx = await createTestRuntime(sqlite, [
        jobHandlerEntry('painting.generate', createPaintingGenerateJobHandler(dependencies)),
      ]);
      const runningFirst = await ctx.runtime.enqueue('painting.generate', {
        ...jobInput,
        images: [],
        paintingId: 'painting-running-1',
      });
      const runningSecond = await ctx.runtime.enqueue('painting.generate', {
        ...jobInput,
        images: [],
        paintingId: 'painting-running-2',
      });
      try {
        await bothStarted.promise;
        const queued = await ctx.runtime.enqueue('painting.generate', {
          ...jobInput,
          images: [],
          paintingId: 'painting-queued-cancel',
        });
        await ctx.runtime.cancel(queued.id, 'user cancelled queued');
        expect((await queued.finished).status).toBe('cancelled');
        await settledCalled.promise;
        expect(dependencies.paintings.markTerminalStatus).toHaveBeenCalledWith(
          'painting-queued-cancel',
          'canceled',
          '2026-01-01T00:00:00.000Z',
        );
      } finally {
        releaseRunning.resolve();
        await Promise.all([runningFirst.finished, runningSecond.finished]);
      }
    });

    it('runs up to two painting jobs concurrently', async () => {
      const dependencies = createDependencies();
      const handler = createPaintingGenerateJobHandler(dependencies);
      expect(handler.defaultConcurrency).toBe(2);

      let startedCount = 0;
      let resolveBothStarted!: () => void;
      const bothStarted = new Promise<void>((resolve) => {
        resolveBothStarted = resolve;
      });
      let finish!: () => void;
      const running = new Promise<void>((resolve) => {
        finish = resolve;
      });
      jest.mocked(dependencies.ai.generateImage).mockImplementation(async () => {
        startedCount += 1;
        if (startedCount === 2) resolveBothStarted();
        await running;
        return { images: [{ base64: 'aW1hZ2U=', mediaType: 'image/png' }] };
      });

      sqlite = new DatabaseSync(':memory:');
      ctx = await createTestRuntime(sqlite, [jobHandlerEntry('painting.generate', handler)]);
      await ctx.runtime.pump({ reason: 'cold-start' });

      const first = await ctx.runtime.enqueue('painting.generate', {
        ...jobInput,
        images: [],
        paintingId: 'painting-concurrent-1',
      });
      const second = await ctx.runtime.enqueue('painting.generate', {
        ...jobInput,
        images: [],
        paintingId: 'painting-concurrent-2',
      });
      try {
        await bothStarted;
        expect(dependencies.ai.generateImage).toHaveBeenCalledTimes(2);
        finish();
        expect((await first.finished).status).toBe('completed');
        expect((await second.finished).status).toBe('completed');
      } finally {
        finish();
      }
    });

    it('rejects an input trashed while its job waits for the painting queue', async () => {
      const dependencies = createDependencies();
      let startedCount = 0;
      let resolveAllStarted!: () => void;
      const allSlotsStarted = new Promise<void>((resolve) => {
        resolveAllStarted = resolve;
      });
      let finish!: () => void;
      const running = new Promise<void>((resolve) => {
        finish = resolve;
      });
      jest.mocked(dependencies.ai.generateImage).mockImplementation(async () => {
        startedCount += 1;
        if (startedCount === 2) resolveAllStarted();
        await running;
        return { images: [{ base64: 'aW1hZ2U=', mediaType: 'image/png' }] };
      });
      sqlite = new DatabaseSync(':memory:');
      ctx = await createTestRuntime(sqlite, [
        jobHandlerEntry('painting.generate', createPaintingGenerateJobHandler(dependencies)),
      ]);
      const runtime = ctx.runtime;
      await runtime.pump({ reason: 'cold-start' });
      const files = new FileEntryService(ctx.db.dbService);
      const library = new FileLibraryService(ctx.db.dbService);
      await files.create({
        id: inputFileId,
        filename: 'input.png',
        mediaType: 'image/png',
        provenance: 'imported',
        size: 1,
      });
      jest.mocked(dependencies.storage.resolve).mockImplementation(async (id) => {
        const entry = await files.findById(id);
        return entry ? { entry, uri: 'file:///retained-input.png' } : null;
      });
      const first = await runtime.enqueue('painting.generate', {
        ...jobInput,
        images: [],
        paintingId: 'painting-first-1',
      });
      const second = await runtime.enqueue('painting.generate', {
        ...jobInput,
        images: [],
        paintingId: 'painting-first-2',
      });
      try {
        await allSlotsStarted;
        const queued = await runtime.enqueue('painting.generate', jobInput);
        await library.trashFileEntry(inputFileId);
        finish();
        await first.finished;
        await second.finished;
        expect((await queued.finished).status).toBe('failed');
        expect(dependencies.storage.readDataUrl).not.toHaveBeenCalled();
        expect(dependencies.ai.generateImage).toHaveBeenCalledTimes(2);
      } finally {
        finish();
      }
    });

    it('completes an enqueued painting.generate job with the generation result', async () => {
      const dependencies = createDependencies();
      sqlite = new DatabaseSync(':memory:');
      ctx = await createTestRuntime(sqlite, [
        jobHandlerEntry('painting.generate', createPaintingGenerateJobHandler(dependencies)),
      ]);

      const handle = await ctx.runtime.enqueue('painting.generate', jobInput, {
        idempotencyKey: 'signature-1',
      });
      const snapshot = await handle.finished;

      expect(snapshot.status).toBe('completed');
      expect(snapshot.queue).toBe('painting');
      expect(snapshot.output).toEqual({
        outputs: [
          {
            fileEntryId: outputFileId,
            mediaType: 'image/png',
            name: 'image.png',
            size: 1,
            uri: 'file:///output.png',
          },
        ],
        painting: painting('painting-1', [outputFileId]),
      });
    });
  });
});
