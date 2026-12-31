import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { Database } from '@/backend/data/db/DbService';
import type { JobService } from '@/backend/data/services/job';
import { JobExecutionError } from '@/backend/services/jobs';
import {
  readVideoTask,
  VIDEO_JOB_TYPE,
  VideoIntentSchema,
  videoJobKey,
  type VideoCheckpoint,
  type VideoIntent,
  type VideoReviewFile,
  type VideosModule,
} from '@/shared/contracts/videos';
import { isTerminalStatus } from '@/shared/data/api/schemas/jobs';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type { VideoAi, VideoSession } from './transport';

interface VideoDependencies {
  ai: VideoAi;
  inspect(
    request: VideoIntent['request'],
    signal: AbortSignal,
    range?: VideoSession['sourceSeconds'],
  ): Promise<VideoReviewFile[]>;
  jobs: Pick<JobService, 'getById' | 'latestByIdempotencyKeyTx'>;
  withWriteTx<T>(run: (tx: Database) => Promise<T>): Promise<T>;
  enqueue(
    tx: Database,
    input: VideoIntent,
    options: { idempotencyKey: string; metadata: { video: VideoCheckpoint } },
  ): Promise<{ id: string }>;
  cancel(jobId: string): Promise<void>;
}

// Bind the reviewed request and the resolved endpoint/key. A refreshed credential must
// never inherit the consent given to a previous account.
function reviewToken(intent: VideoIntent, fingerprint: string) {
  return sha256HexOfText(JSON.stringify([intent, fingerprint]));
}

export function createVideosModule(deps: VideoDependencies): VideosModule {
  async function admit(input: VideoIntent, checkpoint: VideoCheckpoint, resuming?: string) {
    const idempotencyKey = videoJobKey(input.intentId);
    storageMutationGate.assertWritable();
    return deps.withWriteTx(async (tx) => {
      storageMutationGate.assertWritable();
      const previous = await deps.jobs.latestByIdempotencyKeyTx(tx, idempotencyKey);
      if (previous) {
        const original = VideoIntentSchema.parse(previous.input);
        if (previous.type !== VIDEO_JOB_TYPE || JSON.stringify(original) !== JSON.stringify(input))
          throw new Error('Video submission already has different inputs');
        if (!resuming || !isTerminalStatus(previous.status) || previous.id !== resuming)
          return { jobId: previous.id };
      } else if (resuming) {
        throw new Error('Video task is no longer available');
      }
      const job = await deps.enqueue(tx, input, {
        idempotencyKey,
        metadata: { video: checkpoint },
      });
      return { jobId: job.id };
    });
  }
  return {
    async review(raw, signal) {
      const intent = VideoIntentSchema.parse(raw);
      try {
        signal.throwIfAborted();
        const session = await deps.ai.openVideoSession(intent.request, intent.intentId);
        const files = await deps.inspect(intent.request, signal, session.sourceSeconds);
        return {
          ok: true,
          files,
          destination: session.destination,
          token: reviewToken(intent, session.accountFingerprint),
        };
      } catch (error) {
        signal.throwIfAborted();
        return {
          ok: false,
          code: error instanceof JobExecutionError ? error.error.code : 'VIDEO_REVIEW_FAILED',
        };
      }
    },
    async start(raw, token) {
      const intent = VideoIntentSchema.parse(raw);
      const { accountFingerprint } = await deps.ai.openVideoSession(
        intent.request,
        intent.intentId,
      );
      if (token !== reviewToken(intent, accountFingerprint))
        throw new Error('Video review is stale');
      return admit(intent, { phase: 'prepared', accountFingerprint });
    },
    async resume(jobId) {
      const row = await deps.jobs.getById(jobId);
      const task = row && readVideoTask(row);
      if (!task?.canResume || !task.checkpoint) throw new Error('Video task cannot be resumed');
      return admit({ intentId: task.intentId, request: task.request }, task.checkpoint, jobId);
    },
    async cancel(jobId) {
      const row = await deps.jobs.getById(jobId);
      if (row?.type !== VIDEO_JOB_TYPE) throw new Error('Video task unavailable');
      await deps.cancel(jobId);
    },
  };
}
