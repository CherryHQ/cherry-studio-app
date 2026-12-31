import * as z from 'zod';

import { FileEntryIdSchema } from '../file';

/** Each use of a file has its own identity and half-open range on the presentation timeline. */
export const VideoClipSchema = z
  .strictObject({
    id: z.uuid(),
    fileId: FileEntryIdSchema,
    inMs: z.int().nonnegative(),
    outMs: z.int().positive(),
    muted: z.boolean(),
  })
  .refine((clip) => clip.outMs > clip.inMs);
export type VideoClip = z.infer<typeof VideoClipSchema>;

export const VideoLayoutSchema = z.strictObject({
  ratio: z.enum(['16:9', '9:16', '1:1']),
  resolution: z.enum(['720p', '1080p']),
  fit: z.enum(['contain', 'cover']),
});
export type VideoLayout = z.infer<typeof VideoLayoutSchema>;
export const VideoCompositionSchema = VideoLayoutSchema.extend({
  clips: z.array(VideoClipSchema).min(1),
}).refine(({ clips }) => new Set(clips.map((clip) => clip.id)).size === clips.length);
export type VideoComposition = z.infer<typeof VideoCompositionSchema>;

export function canvasSize(layout: VideoLayout) {
  const short = layout.resolution === '720p' ? 720 : 1080;
  const long = (short * 16) / 9;
  return {
    width: layout.ratio === '16:9' ? long : short,
    height: layout.ratio === '9:16' ? long : short,
  };
}

export function clipDuration({ inMs, outMs }: VideoClip) {
  return outMs - inMs;
}
