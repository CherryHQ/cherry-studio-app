import * as z from 'zod';

import { FileOperationError } from '@/backend/services/file/errors';
import {
  canDecodeMedia,
  canRenderMedia,
  inspectImageFile,
  joinAudio,
  renderMedia,
} from '@/backend/services/file/media';
import { FileEntryIdSchema, SafeNameSchema } from '@/shared/data/types/file';

import type { RuntimeTool } from '../../../runtime';
import {
  checkSource,
  type FileAccess,
  fileOperation,
  localSource,
  normalizeOutputFilename,
  publishFile,
} from '../operation';

const unit = z.number().min(0).max(1);
const rect = z
  .strictObject({ x: unit, y: unit, width: unit, height: unit })
  .refine(
    (r) => r.width > 0 && r.height > 0 && r.x + r.width <= 1 && r.y + r.height <= 1,
    'Rectangle must fit within the image.',
  );
const imageSchema = z.strictObject({
  file_entry_ids: z.array(FileEntryIdSchema).min(1).max(12),
  filename: SafeNameSchema,
  format: z.enum(['jpg', 'png']),
  edge: z.int().min(16).max(4096).optional(),
  quality: z.number().min(0.1).max(1).optional(),
  crop: rect.optional(),
  masks: z.array(rect).max(50).optional(),
  watermark: z.string().min(1).max(120).optional(),
  horizontal: z.boolean().optional(),
  seconds: z.number().nonnegative().optional(),
});
const audioSchema = z.strictObject({
  clips: z
    .array(
      z.strictObject({
        file_entry_id: FileEntryIdSchema,
        start: z.number().nonnegative().optional(),
        end: z.number().positive().optional(),
      }),
    )
    .min(1)
    .max(20),
  filename: SafeNameSchema,
});

export function createMediaTools(access: FileAccess): RuntimeTool[] {
  const tools: RuntimeTool[] = [];
  if (canRenderMedia)
    tools.push(
      fileOperation(
        'process_image',
        'Process image',
        'Save one flattened JPG or PNG. Provide images in stacking order (vertical by default) or one video with seconds for a frame. edge bounds each input before crop. crop is relative to each resized input, masks are solid black rectangles relative to the final canvas. Coordinates are fractions from top left. Verify masks visually before sharing. For routine resize, format conversion or stacking without masks, rely on the returned verified format and dimensions without extra read_file calls. For separate batch outputs call once per image.',
        imageSchema,
        async (input, signal) => {
          const { file_entry_ids, filename, format, seconds, ...options } = input;
          if (seconds !== undefined && file_entry_ids.length !== 1)
            throw new FileOperationError('Select one video.');
          const name = normalizeOutputFilename(filename, format);
          if (!name) throw new FileOperationError('Filename must match format.');
          const files = await Promise.all(file_entry_ids.map((id) => localSource(access, id)));
          const edge =
            options.edge ?? Math.min(2048, Math.floor(Math.sqrt(16000000 / files.length)));
          if (edge * edge * files.length > 16777216)
            throw new FileOperationError('Lower edge to fit the image memory budget.');
          return publishFile(
            access,
            name,
            format === 'jpg' ? 'image/jpeg' : 'image/png',
            signal,
            async (uri) => {
              await renderMedia(
                {
                  ...options,
                  format,
                  seconds,
                  edge,
                  sources: files.map((f) => f.uri),
                  quality: options.quality ?? 0.85,
                  masks: options.masks ?? [],
                  horizontal: options.horizontal ?? false,
                },
                uri,
                signal,
              );
              for (const file of files) await checkSource(access, file);
            },
            'generated',
            (_entry, finalUri) => inspectImageFile(finalUri),
          );
        },
      ),
    );
  if (canDecodeMedia())
    tools.push(
      fileOperation(
        'process_media',
        'Extract and join audio',
        'Extract audio from audio/video files, trim and concatenate in clip order. Optional start and end are seconds. Output is 16 kHz mono PCM WAV for speech, up to two hours total. For transcribe_audio keep each output under 100 MiB by splitting long recordings into clips of at most 50 minutes. Use process_image for video frames.',
        audioSchema,
        async ({ clips, filename }, signal) => {
          const name = normalizeOutputFilename(filename, 'wav');
          if (!name) throw new FileOperationError('Use a WAV filename.');
          const files = await Promise.all(clips.map((c) => localSource(access, c.file_entry_id)));
          return publishFile(access, name, 'audio/wav', signal, async (uri) => {
            await joinAudio(
              files.map((file, i) => ({
                uri: file.uri,
                start: clips[i]!.start,
                end: clips[i]!.end,
              })),
              uri,
              signal,
            );
            for (const file of files) await checkSource(access, file);
          });
        },
      ),
    );
  return tools;
}
