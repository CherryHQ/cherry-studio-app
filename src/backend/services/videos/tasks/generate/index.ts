import type { CreationService } from '@/backend/data/services/creation';
import { isHttpError } from '@/backend/services/http';
import { JobExecutionError, type JobHandlerFor } from '@/backend/services/jobs';
import { parseRetryAfterDelayMs } from '@/backend/utils/httpRetryAfter';
import {
  type VideoCheckpoint,
  VideoCheckpointSchema,
  type VideoIntent,
  VideoIntentSchema,
} from '@/shared/contracts/videos';
import { parseUniqueModelId } from '@/shared/data/types/model';
import { videoPrompt, type VideoRequest } from '@/shared/data/types/video';
import { waitWithAbort } from '@/shared/utils/waitWithAbort';

import type { VideoAi, VideoArtifact, VideoSession } from '../../transport';

declare module '@/backend/services/jobs/definitions' {
  interface JobRegistry {
    'video.generate': VideoIntent;
  }
}

export interface VideoStorage {
  readInputs(
    request: VideoRequest,
    signal: AbortSignal,
    sourceSeconds?: VideoSession['sourceSeconds'],
  ): Promise<ReadonlyMap<string, string>>;
  available(id: string): Promise<boolean>;
  store(
    artifact: VideoArtifact,
    prompt: string,
    ordinal: number,
    reserve: (id: string) => Promise<void>,
    signal: AbortSignal,
  ): Promise<string>;
}

interface VideoJobDependencies {
  ai: VideoAi;
  creations: Pick<CreationService, 'getById' | 'create'>;
  storage: VideoStorage;
}

type VideoContext = Parameters<JobHandlerFor<'video.generate'>['execute']>[0];
type StoredTask = Extract<VideoCheckpoint, { phase: 'polling' | 'downloading' }>;
type Download = Extract<VideoCheckpoint, { phase: 'downloading' }>;

function failure(code: string) {
  // Never persist a provider exception, signed URL, serialized request, or attachment bytes.
  return new JobExecutionError({ code, message: code, retryable: false });
}

async function save(ctx: VideoContext, video: VideoCheckpoint) {
  await ctx.patchMetadata({ video });
  ctx.signal.throwIfAborted();
}

async function poll(ctx: VideoContext, session: VideoSession, task: StoredTask) {
  let progress = task.phase === 'polling' ? task.progress : undefined;
  const interval = 5000;
  for (;;) {
    ctx.signal.throwIfAborted();
    const status = await session.poll(task.taskId, ctx.signal).catch(async (error: unknown) => {
      if (
        !isHttpError(error) ||
        !(
          error.kind === 'network' ||
          error.kind === 'timeout' ||
          error.status === 429 ||
          (error.status ?? 0) >= 500
        )
      )
        throw error;
      const delay = parseRetryAfterDelayMs(error.retryAfter, Date.now(), 30 * 60_000) ?? interval;
      await waitWithAbort(Math.max(interval, delay), ctx.signal);
      return null;
    });
    if (!status) continue;
    if (status.state === 'failed') {
      if (task.phase === 'polling')
        await save(ctx, {
          phase: 'rejected',
          taskId: task.taskId,
          accountFingerprint: task.accountFingerprint,
        });
      throw failure('VIDEO_PROVIDER_FAILED');
    }
    if (status.state === 'ready') return status.artifacts;
    if (task.phase === 'polling' && status.progress !== undefined && status.progress !== progress) {
      progress = status.progress;
      await save(ctx, { ...task, progress });
      ctx.reportProgress(progress);
    }
    await waitWithAbort(interval, ctx.signal);
  }
}

async function collect(
  ctx: VideoContext,
  deps: VideoJobDependencies,
  input: VideoIntent,
  task: StoredTask,
  session?: VideoSession,
) {
  let state = task.phase === 'downloading' ? task : undefined;
  if (
    state &&
    (state.files.length > state.count || new Set(state.files).size !== state.files.length)
  )
    throw failure('VIDEO_OUTPUT_MISMATCH');
  // A row can commit just before the final checkpoint. A repair can fill an earlier slot.
  if (state?.reservation && (await deps.storage.available(state.reservation))) {
    const index = state.reservationIndex ?? state.files.length;
    if (index >= state.count || index > state.files.length) throw failure('VIDEO_OUTPUT_MISMATCH');
    const files = state.files.slice();
    files[index] = state.reservation;
    state = { ...state, files, reservation: undefined, reservationIndex: undefined };
    await save(ctx, state);
  }
  const retained = new Set<number>();
  if (state) {
    for (const [index, id] of state.files.entries()) {
      ctx.signal.throwIfAborted();
      if (await deps.storage.available(id)) retained.add(index);
    }
    if (retained.size === state.count) return state.files;
  }

  const connection = session ?? (await deps.ai.openVideoSession(input.request, input.intentId));
  if (connection.accountFingerprint !== task.accountFingerprint)
    throw failure('VIDEO_ACCOUNT_CHANGED');
  const artifacts = await poll(ctx, connection, task);
  if (!artifacts.length || (state && state.count !== artifacts.length))
    throw failure('VIDEO_OUTPUT_MISMATCH');
  const download: Download = state ?? {
    phase: 'downloading',
    accountFingerprint: task.accountFingerprint,
    taskId: task.taskId,
    count: artifacts.length,
    files: [],
  };
  await save(ctx, download);

  const files = [...download.files];
  for (let index = 0; index < artifacts.length; index++) {
    if (retained.has(index)) continue;
    const id = await deps.storage.store(
      artifacts[index],
      videoPrompt(input.request),
      index + 1,
      (reservation) =>
        save(ctx, { ...download, files: [...files], reservation, reservationIndex: index }),
      ctx.signal,
    );
    files[index] = id;
    await save(ctx, {
      ...download,
      files: [...files],
      reservation: undefined,
      reservationIndex: undefined,
    });
  }
  return files;
}

async function execute(ctx: VideoContext, deps: VideoJobDependencies) {
  const input = VideoIntentSchema.parse(ctx.input);
  const { request, intentId } = input;
  const checkpoint = VideoCheckpointSchema.parse(ctx.metadata.video);
  const { providerId } = parseUniqueModelId(request.uniqueModelId);
  const prompt = videoPrompt(request);
  const existing = await deps.creations.getById(intentId);
  if (existing) {
    if (
      existing.kind !== 'video' ||
      existing.providerId !== providerId ||
      existing.modelId !== request.uniqueModelId ||
      existing.prompt !== prompt
    )
      throw failure('VIDEO_INTENT_CONFLICT');
    return { creationId: intentId, files: existing.files.output };
  }

  let task: StoredTask;
  let session: VideoSession | undefined;
  if (checkpoint.phase === 'submitting') throw failure('VIDEO_SUBMISSION_UNKNOWN');
  if (checkpoint.phase === 'rejected') throw failure('VIDEO_PROVIDER_FAILED');
  if (checkpoint.phase === 'prepared') {
    session = await deps.ai.openVideoSession(request, intentId);
    const { accountFingerprint } = session;
    if (accountFingerprint !== checkpoint.accountFingerprint)
      throw failure('VIDEO_ACCOUNT_CHANGED');
    const media = await deps.storage.readInputs(request, ctx.signal, session.sourceSeconds);
    // Persist the ambiguous window BEFORE the only paid operation. Never replay a POST
    // when the process dies or connectivity is lost before the server ID is known.
    await save(ctx, { phase: 'submitting', accountFingerprint });
    const taskId = await session.submit(media, ctx.signal).catch(async (error: unknown) => {
      if (isHttpError(error) && [400, 401, 403, 413, 422].includes(error.status ?? 0)) {
        await save(ctx, { phase: 'rejected', accountFingerprint });
        throw failure('VIDEO_PROVIDER_FAILED');
      }
      throw failure('VIDEO_SUBMISSION_UNKNOWN');
    });
    task = { phase: 'polling', accountFingerprint, taskId };
    await save(ctx, task);
  } else {
    task = checkpoint;
  }

  const files = await collect(ctx, deps, input, task, session);
  for (const file of files)
    if (!(await deps.storage.available(file))) throw failure('VIDEO_OUTPUT_MISSING');
  ctx.signal.throwIfAborted();
  await deps.creations.create({
    id: intentId,
    kind: 'video',
    providerId,
    modelId: request.uniqueModelId,
    prompt,
    files: { input: request.inputs.map((item) => item.fileId), output: files },
  });
  return { creationId: intentId, files };
}

export function createVideoGenerateJobHandler(
  deps: VideoJobDependencies,
): JobHandlerFor<'video.generate'> {
  return {
    executionClass: 'user-continued',
    recovery: 'retry',
    defaultQueue: () => 'video',
    defaultConcurrency: 2,
    defaultRetryPolicy: { backoff: 'none', maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0 },
    defaultTimeoutMs: 30 * 60_000,
    async execute(ctx) {
      try {
        return await execute(ctx, deps);
      } catch (error) {
        ctx.signal.throwIfAborted();
        if (error instanceof JobExecutionError) throw error;
        throw failure('VIDEO_INTERRUPTED');
      }
    },
  };
}
