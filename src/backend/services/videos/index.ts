import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { Database } from '@/backend/data/db/DbService';
import type { JobService } from '@/backend/data/services/job';
import {
  readVideoTask,
  VIDEO_JOB_TYPE,
  VideoIntentSchema,
  type VideoCheckpoint,
  type VideoIntent,
  type VideosModule,
} from '@/shared/contracts/videos';
import { isTerminalStatus } from '@/shared/data/api/schemas/jobs';

import type { VideoAi } from './transport';

interface VideoDependencies {
  ai: VideoAi;
  jobs: Pick<JobService, 'getById' | 'latestByIdempotencyKeyTx'>;
  withWriteTx<T>(run: (tx: Database) => Promise<T>): Promise<T>;
  enqueue(
    tx: Database,
    input: VideoIntent,
    options: { idempotencyKey: string; metadata: { video: VideoCheckpoint } },
  ): Promise<{ id: string }>;
  cancel(jobId: string): Promise<void>;
}

export function createVideosModule(deps: VideoDependencies): VideosModule {
  async function admit(input: VideoIntent, checkpoint: VideoCheckpoint, resuming?: string) {
    const idempotencyKey = `${VIDEO_JOB_TYPE}:${input.intentId}`;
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
    async start(raw) {
      const intent = VideoIntentSchema.parse(raw);
      const { accountFingerprint } = await deps.ai.openVideoSession(
        intent.request,
        intent.intentId,
      );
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
