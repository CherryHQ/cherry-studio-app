import { File, FileMode } from 'expo-file-system';

import { pcmHeader, pcmSamples } from '@/backend/services/voice/pcmWave';
import { MAX_AUDIO_DURATION_SECONDS } from '@/shared/utils/audioFileTypes';

import { fileMedia } from '../../../../../modules/file-media';
import { getVoiceInput } from '../../../../../modules/voice-input';
import { FileOperationError } from '../errors';
import { inspectImageHeader, type ImageFileFacts } from '../formats/image';

const IMAGE_HEADER_INSPECT_BYTES = 256 * 1024;

export type { ImageFileFacts };
export const canInspectVideo = typeof fileMedia?.videoInfo === 'function';

export async function inspectVideoFile(uri: string) {
  if (!fileMedia?.videoInfo)
    throw new FileOperationError('Video processing requires an updated client.');
  const info = await fileMedia.videoInfo(uri);
  if (![info.width, info.height, info.duration].every((v) => Number.isFinite(v) && v > 0))
    throw new FileOperationError('Invalid video track.');
  return info;
}

export const canComposeVideo =
  typeof fileMedia?.composeVideo === 'function' && typeof fileMedia.cancelVideo === 'function';

export async function composeVideoFile(
  job: {
    width: number;
    height: number;
    fit: 'contain' | 'cover';
    clips: { uri: string; inMs: number; outMs: number; muted: boolean; hasAudio: boolean }[];
  },
  output: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!fileMedia?.composeVideo || !fileMedia.cancelVideo)
    throw new FileOperationError('Video export requires an updated client.');
  const stop = () => {
    // Wait for the encoder promise before removing the target, even if cancellation itself fails.
    void fileMedia.cancelVideo?.(output).catch(() => undefined);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    await fileMedia.composeVideo(JSON.stringify(job), output);
  } finally {
    signal.removeEventListener('abort', stop);
  }
  signal.throwIfAborted();
}

export const canRenderMedia = typeof fileMedia?.render === 'function';
export function canDecodeMedia() {
  return typeof getVoiceInput()?.decodeMediaChunk === 'function';
}

/** Reads verified container format and dimensions from the saved image file header. */
export function inspectImageFile(uri: string): ImageFileFacts | undefined {
  try {
    const file = new File(uri);
    if (!file.exists || !file.size) return undefined;
    const handle = file.open(FileMode.ReadOnly);
    try {
      const length = Math.min(file.size, IMAGE_HEADER_INSPECT_BYTES);
      return inspectImageHeader(handle.readBytesSync(length));
    } finally {
      handle.close();
    }
  } catch {
    return undefined;
  }
}

export async function renderMedia(job: object, output: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!fileMedia) throw new FileOperationError('Image processing requires an updated client.');
  await fileMedia.render(JSON.stringify(job), output);
  signal.throwIfAborted();
  if (!new File(output).size) throw new FileOperationError('Image output is empty.');
}

type Clip = { uri: string; start?: number; end?: number };

/** Decode one window at a time and patch the WAV header only after the last successful write. */
export async function joinAudio(sources: Clip[], uri: string, signal: AbortSignal) {
  const native = getVoiceInput();
  if (!native?.decodeMediaChunk)
    throw new FileOperationError('Audio conversion requires an updated client.');
  const output = new File(uri);
  output.create();
  const handle = output.open(FileMode.WriteOnly);
  let size = 0;
  let seconds = 0;
  try {
    handle.writeBytesSync(pcmHeader(0));
    for (const clip of sources) {
      let position = clip.start ?? 0;
      let end = clip.end ?? Infinity;
      if (position >= end) throw new FileOperationError('Clip end must follow start.');
      while (position < end) {
        signal.throwIfAborted();
        const duration = Math.min(30, end - position);
        const chunk = await native.decodeMediaChunk(clip.uri, position, duration);
        const file = new File(chunk.uri);
        try {
          if (
            !Number.isFinite(chunk.totalSeconds) ||
            !Number.isFinite(chunk.endSeconds) ||
            chunk.endSeconds <= position ||
            chunk.endSeconds > chunk.totalSeconds ||
            chunk.endSeconds > position + duration + 0.01
          )
            throw new FileOperationError('Invalid decoder window.');
          if (clip.end !== undefined && clip.end > chunk.totalSeconds + 0.01)
            throw new FileOperationError('Clip exceeds track duration.');
          end = Math.min(end, chunk.totalSeconds);
          if (seconds + end - position > MAX_AUDIO_DURATION_SECONDS + 0.01)
            throw new FileOperationError('Combined audio exceeds two hours.');
          const samples = await pcmSamples(file, signal);
          signal.throwIfAborted();
          await handle.writeBytes(samples);
          size += samples.length;
          seconds += chunk.endSeconds - position;
          position = chunk.endSeconds;
        } finally {
          if (file.exists) file.delete();
        }
      }
    }
    signal.throwIfAborted();
    if (!size) throw new FileOperationError('No decoded samples.');
    handle.offset = 0;
    handle.writeBytesSync(pcmHeader(size));
  } finally {
    handle.close();
  }
  if (output.size !== size + 44) throw new FileOperationError('Incomplete audio output.');
}
