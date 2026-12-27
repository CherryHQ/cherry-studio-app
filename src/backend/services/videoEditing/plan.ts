import {
  VideoEditError,
  type VideoExportReview,
  type VideoSource,
} from '@/shared/contracts/videoEditing';
import {
  canvasSize,
  clipDuration,
  VideoCompositionSchema,
  type VideoComposition,
} from '@/shared/data/types/videoEditing';

export async function prepareComposition(
  input: VideoComposition,
  resolve: (fileId: string) => Promise<{ info: VideoSource; uri: string }>,
  availableBytes: number | null,
) {
  const checked = VideoCompositionSchema.safeParse(input);
  if (!checked.success) throw new VideoEditError('range');
  const { clips, fit } = checked.data;
  const sources = new Map<string, Awaited<ReturnType<typeof resolve>>>();
  // Probe repeated sources once and keep native decoder allocation sequential.
  for (const clip of clips) {
    if (!sources.has(clip.fileId)) sources.set(clip.fileId, await resolve(clip.fileId));
  }
  let durationMs = 0;
  let estimate = 0;
  let hasAudio = false;
  const segments = clips.map((clip) => {
    const { info, uri } = sources.get(clip.fileId)!;
    if (clip.outMs > info.durationMs) throw new VideoEditError('range');
    const span = clipDuration(clip);
    durationMs += span;
    estimate += (span / info.durationMs) * info.size;
    if (!clip.muted && info.hasAudio) hasAudio = true;
    return { uri, inMs: clip.inMs, outMs: clip.outMs, muted: clip.muted, hasAudio: info.hasAudio };
  });
  const review: VideoExportReview = {
    durationMs,
    hasAudio,
    estimatedBytes: Math.ceil(estimate),
    availableBytes,
  };
  return { review, job: { ...canvasSize(checked.data), fit, clips: segments } };
}

export function checkOutput(
  { job, review }: Awaited<ReturnType<typeof prepareComposition>>,
  output: { duration: number; width: number; height: number; hasAudio?: number },
) {
  // Account for frame boundaries at each cut and final audio encoder padding.
  const toleranceMs = Math.ceil((1000 * job.clips.length) / 30) + 64;
  if (
    Math.abs(output.duration * 1000 - review.durationMs) > toleranceMs ||
    Math.round(output.width) !== job.width ||
    Math.round(output.height) !== job.height ||
    output.hasAudio !== Number(review.hasAudio)
  )
    throw new VideoEditError('render');
}
