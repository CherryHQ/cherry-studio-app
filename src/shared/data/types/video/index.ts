import * as z from 'zod';

import { FileEntryIdSchema } from '../file';
import { UniqueModelIdSchema } from '../model';

export const VideoModeSchema = z.enum([
  't2v',
  'i2v',
  'keyframe',
  'reference',
  'edit',
  'extend',
  'multishot',
]);
export type VideoMode = z.infer<typeof VideoModeSchema>;

export const VideoInputSchema = z.strictObject({
  fileId: FileEntryIdSchema,
  role: z.enum(['firstFrame', 'lastFrame', 'referenceImage', 'referenceAudio', 'sourceVideo']),
});
export type VideoInput = z.infer<typeof VideoInputSchema>;

export const VideoShotSchema = z.strictObject({
  prompt: z.string().trim().min(1),
  seconds: z.int().positive(),
});

// Only replayable user intent belongs here. Credentials, bytes, signed URLs and provider
// responses never cross the job boundary. Role ordering belongs to the request, not the receipt.
export const VideoRequestSchema = z.strictObject({
  uniqueModelId: UniqueModelIdSchema,
  prompt: z.string().trim(),
  mode: VideoModeSchema,
  inputs: z.array(VideoInputSchema),
  shots: z.array(VideoShotSchema),
  duration: z.int().positive().optional(),
  ratio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']).optional(),
  resolution: z.enum(['480p', '720p', '1080p']).optional(),
  generateAudio: z.boolean().optional(),
});

export type VideoRequest = z.infer<typeof VideoRequestSchema>;
export type VideoShot = z.infer<typeof VideoShotSchema>;
export type VideoRatio = NonNullable<VideoRequest['ratio']>;
export type VideoResolution = NonNullable<VideoRequest['resolution']>;

/** Multi-shot direction is sent as one timed script, not a promise of frame-accurate cuts. */
export function videoPrompt(request: VideoRequest): string {
  if (request.mode !== 'multishot') return request.prompt;
  let start = 0;
  const lines = request.shots.map(({ prompt, seconds }) => {
    const line = `[${start}s–${start + seconds}s] ${prompt}`;
    start += seconds;
    return line;
  });
  return [request.prompt, ...lines].filter(Boolean).join('\n');
}
