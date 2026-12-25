import { File, FileMode } from 'expo-file-system';

import { pcmHeader, pcmSamples } from '@/backend/services/voice/pcmWave';
import { MAX_AUDIO_DURATION_SECONDS } from '@/shared/utils/audioFileTypes';

import { fileMedia } from '../../../../../modules/file-media';
import { getVoiceInput } from '../../../../../modules/voice-input';
import { FileOperationError } from '../errors';

export const canRenderMedia = typeof fileMedia?.render === 'function';
export function canDecodeMedia() {
  return typeof getVoiceInput()?.decodeMediaChunk === 'function';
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
