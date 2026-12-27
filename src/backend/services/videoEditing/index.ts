import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as z from 'zod';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { fileContent } from '@/backend/services/file';
import {
  canComposeVideo,
  canInspectVideo,
  canRenderMedia,
  composeVideoFile,
  inspectImageFile,
  inspectVideoFile,
  renderMedia,
} from '@/backend/services/file/media';
import {
  VideoEditError,
  type VideoEditingModule,
  type VideoSource,
} from '@/shared/contracts/videoEditing';
import { FileEntryIdSchema, readableFilename, SafeNameSchema } from '@/shared/data/types/file';
import type { VideoComposition } from '@/shared/data/types/videoEditing';

import { checkOutput, prepareComposition } from './plan';

function freeSpace() {
  const bytes = Paths.availableDiskSpace;
  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
}

export function createVideoEditingModule(
  files: Pick<typeof fileContent, 'resolve' | 'createFileEntry'>,
  track: <T>(write: Promise<T>) => Promise<T>,
): VideoEditingModule {
  // A long sequence can mount many metadata observers at once. Serialize probes at the native boundary.
  let pending = Promise.resolve();
  async function source(fileId: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!canInspectVideo) throw new VideoEditError('client');
    try {
      const resolved = await files.resolve(FileEntryIdSchema.parse(fileId));
      if (!resolved?.uri.startsWith('file:///') || !resolved.entry.mediaType.startsWith('video/'))
        throw new VideoEditError('source');
      const { entry, uri } = resolved;
      const file = new File(uri);
      if (!file.exists || file.size !== entry.size || !file.size)
        throw new VideoEditError('source');
      const probe = pending.then(() => {
        signal.throwIfAborted();
        return inspectVideoFile(uri);
      });
      pending = probe.then(
        () => undefined,
        () => undefined,
      );
      const facts = await probe;
      signal.throwIfAborted();
      const info: VideoSource = {
        fileId,
        filename: entry.filename,
        size: entry.size,
        width: Math.round(facts.width),
        height: Math.round(facts.height),
        durationMs: Math.round(facts.duration * 1000),
        hasAudio: facts.hasAudio === 1,
      };
      if (!info.durationMs) throw new VideoEditError('source');
      return { uri, info };
    } catch {
      signal.throwIfAborted();
      throw new VideoEditError('source');
    }
  }

  async function prepare(input: VideoComposition, signal: AbortSignal) {
    if (!canComposeVideo) throw new VideoEditError('client');
    return prepareComposition(input, (id) => source(id, signal), freeSpace());
  }

  async function save(
    extension: 'mp4' | 'jpg',
    signal: AbortSignal,
    encode: (target: string) => Promise<string>,
  ) {
    signal.throwIfAborted();
    storageMutationGate.assertWritable();
    const file = new File(Paths.cache, `cut-${randomUUID()}.${extension}`);
    try {
      const name = await encode(file.uri);
      signal.throwIfAborted();
      if (!file.exists || !file.size) throw new VideoEditError('render');
      const space = freeSpace();
      if (space !== null && space < file.size) throw new VideoEditError('space');
      storageMutationGate.assertWritable();
      return await files.createFileEntry(
        {
          uri: file.uri,
          mediaType: extension === 'mp4' ? 'video/mp4' : 'image/jpeg',
          name: readableFilename(name, { extension, fallback: 'video' }),
          provenance: 'document-export',
        },
        signal,
      );
    } catch (error) {
      signal.throwIfAborted();
      // Keep native paths and platform-specific encoder diagnostics out of UI errors.
      throw error instanceof VideoEditError ? error : new VideoEditError('render');
    } finally {
      try {
        if (file.exists) file.delete();
      } catch {
        // A cache cleanup failure must not turn an already committed export into a retry.
      }
    }
  }

  return {
    async inspect(fileId, signal) {
      return (await source(fileId, signal)).info;
    },
    async review(input, signal) {
      return (await prepare(input, signal)).review;
    },
    compose(input, title, signal) {
      return track(
        save('mp4', signal, async (target) => {
          const name = SafeNameSchema.parse(title);
          const plan = await prepare(input, signal);
          await composeVideoFile(plan.job, target, signal);
          checkOutput(plan, await inspectVideoFile(target));
          return name;
        }),
      );
    },
    frame(fileId, positionMs, signal) {
      return track(
        save('jpg', signal, async (target) => {
          if (!canRenderMedia) throw new VideoEditError('client');
          const { uri, info } = await source(fileId, signal);
          if (!z.int().nonnegative().safeParse(positionMs).success || positionMs >= info.durationMs)
            throw new VideoEditError('range');
          await renderMedia(
            {
              sources: [uri],
              format: 'jpg',
              edge: 4096,
              quality: 0.95,
              seconds: positionMs / 1000,
              masks: [],
              horizontal: false,
            },
            target,
            signal,
          );
          if (inspectImageFile(target)?.format !== 'jpeg') throw new VideoEditError('render');
          return info.filename.replace(/\.[^.]+$/, '');
        }),
      );
    },
  };
}
