import * as z from 'zod';

import { isTerminalStatus, type JobSnapshot } from '@/shared/data/api/schemas/jobs';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import { VideoRequestSchema } from '@/shared/data/types/video';

export const VIDEO_JOB_TYPE = 'video.generate';
export function videoJobKey(intentId: string) {
  return `${VIDEO_JOB_TYPE}:${intentId}`;
}

export const VideoIntentSchema = z.strictObject({
  intentId: z.uuid(),
  request: VideoRequestSchema,
});
export type VideoIntent = z.infer<typeof VideoIntentSchema>;

const account = { accountFingerprint: z.string().regex(/^[0-9a-f]{64}$/) };
const accepted = { ...account, taskId: z.string().min(1) };
export const VideoCheckpointSchema = z.discriminatedUnion('phase', [
  z.strictObject({ phase: z.literal('prepared'), ...account }),
  z.strictObject({ phase: z.literal('submitting'), ...account }),
  z.strictObject({
    phase: z.literal('polling'),
    ...accepted,
    progress: z.number().min(0).max(99).optional(),
  }),
  z.strictObject({ phase: z.literal('rejected'), ...account, taskId: accepted.taskId.optional() }),
  z.strictObject({
    phase: z.literal('downloading'),
    ...accepted,
    count: z.int().positive(),
    files: z.array(FileEntryIdSchema),
    reservation: FileEntryIdSchema.optional(),
    reservationIndex: z.int().nonnegative().optional(),
  }),
]);
export type VideoCheckpoint = z.infer<typeof VideoCheckpointSchema>;

export function readVideoTask(job: JobSnapshot) {
  if (job.type !== VIDEO_JOB_TYPE) return null;
  const input = VideoIntentSchema.safeParse(job.input);
  const state = VideoCheckpointSchema.optional().safeParse(job.metadata.video);
  if (!input.success || !state.success) return null;
  const checkpoint = state.data;
  const active = !isTerminalStatus(job.status);
  const canResume =
    !active &&
    job.status !== 'completed' &&
    (checkpoint?.phase === 'polling' || checkpoint?.phase === 'downloading');
  return { job, active, canResume, checkpoint, ...input.data };
}

export type VideoTask = NonNullable<ReturnType<typeof readVideoTask>>;

export type VideoDestination = { provider: string; model: string; origin: string; account: string };
export type VideoReviewFile = {
  fileId: string;
  name: string;
  size: number;
  mime: string;
  seconds?: number;
};

export type VideoReview =
  | { ok: true; token: string; destination: VideoDestination; files: VideoReviewFile[] }
  | { ok: false; code: string };

export interface VideosModule {
  /** Local-only consent preview. Never posts, encodes, polls or starts a task. */
  review(input: VideoIntent, signal: AbortSignal): Promise<VideoReview>;
  /** A new intent requires explicit submission. A duplicate tap joins the existing intent. */
  start(input: VideoIntent, reviewToken: string): Promise<{ jobId: string }>;
  /** Continue a retained checkpoint. Callers cannot supply a remote id, account, or new prompt. */
  resume(jobId: string): Promise<{ jobId: string }>;
  /** Stops local work. None of these transports confirms cancellation on the provider. */
  cancel(jobId: string): Promise<void>;
}
