import { File, FileMode, Paths } from 'expo-file-system';

import { createOrderedUuid } from '@/backend/data/db/schemas';
import { fileEntryService } from '@/backend/data/services/fileEntry';
import { downloadFile } from '@/backend/services/download';
import { canInspectVideo, inspectImageFile, inspectVideoFile } from '@/backend/services/file/media';
import {
  createInternalEntry,
  getInternalFileUri,
  resolveFileEntry,
} from '@/backend/services/file/storage';
import { JobExecutionError } from '@/backend/services/jobs';
import type { VideoReviewFile } from '@/shared/contracts/videos';
import { readableFilename } from '@/shared/data/types/file';
import { videoPrompt, type VideoRequest } from '@/shared/data/types/video';

import type { VideoStorage } from './tasks/generate';
import type { VideoArtifact, VideoSession } from './transport';

const MIB = 1024 * 1024;
// Inline base64 expands by 4/3 before JSON serialization. Keep headroom inside a 64 MiB
// request, and cap in-memory authenticated downloads separately from disk-backed transfers.
const MAX_INLINE_BYTES = 45 * MIB;
const MAX_PRIVATE_BYTES = 64 * MIB;
const MAX_TRANSFER_BYTES = 512 * MIB;

function invalid(code: string): never {
  throw new JobExecutionError({ code, message: code, retryable: false });
}

async function checkVideo(file: File) {
  const handle = file.open(FileMode.ReadOnly);
  try {
    // A successful HTTP response may still carry an error page or a different container.
    const bytes = handle.readBytesSync(12);
    if (bytes.length !== 12 || String.fromCharCode(...bytes.slice(4, 8)) !== 'ftyp')
      invalid('VIDEO_INVALID_MEDIA');
  } finally {
    handle.close();
  }
  return inspectVideoFile(file.uri);
}

async function download(artifact: VideoArtifact, file: File, signal: AbortSignal) {
  if (artifact.kind === 'public') {
    await downloadFile({
      url: artifact.url,
      destination: file.uri,
      signal,
      timeoutMs: 120_000,
      maxBytes: MAX_TRANSFER_BYTES,
      validation: 'caller',
      reuseCached: false,
    });
  } else {
    const data = await artifact.read(MAX_PRIVATE_BYTES, signal);
    signal.throwIfAborted();
    if (!data.length || data.length > MAX_PRIVATE_BYTES) invalid('VIDEO_INVALID_MEDIA');
    await file.write(data);
  }
  signal.throwIfAborted();
  await checkVideo(file);
}

async function inspectInputs(
  request: VideoRequest,
  signal: AbortSignal,
  sourceSeconds?: VideoSession['sourceSeconds'],
) {
  if (!canInspectVideo) invalid('VIDEO_CLIENT_REQUIRED');
  const sources: { file: File; summary: VideoReviewFile }[] = [];
  let total = new TextEncoder().encode(videoPrompt(request)).length;
  for (const { fileId, role } of request.inputs) {
    signal.throwIfAborted();
    const resolved = await resolveFileEntry(fileEntryService, fileId);
    if (!resolved) invalid('VIDEO_INPUT_MISSING');
    const file = new File(resolved.uri);
    const size = file.size;
    if (!size || size !== resolved.entry.size) invalid('VIDEO_INPUT_MISSING');
    total += size;
    if (total > MAX_INLINE_BYTES) invalid('VIDEO_INPUT_TOO_LARGE');
    let seconds: number | undefined;
    let mime = resolved.entry.mediaType;
    if (role === 'sourceVideo') {
      if (mime !== 'video/mp4') invalid('VIDEO_INVALID_MEDIA');
      const info = await checkVideo(file);
      seconds = info.duration;
      if (sourceSeconds && (info.duration < sourceSeconds.min || info.duration > sourceSeconds.max))
        invalid('VIDEO_SOURCE_DURATION');
    } else if (role === 'referenceAudio') {
      if (!['audio/mpeg', 'audio/wav', 'audio/x-wav'].includes(mime))
        invalid('VIDEO_INVALID_MEDIA');
      if (size >= 15 * MIB) invalid('VIDEO_INPUT_TOO_LARGE');
      mime = mime === 'audio/mpeg' ? 'audio/mp3' : 'audio/wav';
    } else {
      const info = inspectImageFile(file.uri);
      if (!info || !['jpeg', 'png', 'webp'].includes(info.format)) invalid('VIDEO_INVALID_MEDIA');
      if (size >= 30 * MIB) invalid('VIDEO_INPUT_TOO_LARGE');
      mime = `image/${info.format}`;
    }
    sources.push({ file, summary: { fileId, name: resolved.entry.filename, size, mime, seconds } });
  }
  signal.throwIfAborted();
  return sources;
}

export async function reviewVideoInputs(
  request: VideoRequest,
  signal: AbortSignal,
  sourceSeconds?: VideoSession['sourceSeconds'],
) {
  return (await inspectInputs(request, signal, sourceSeconds)).map((source) => source.summary);
}

export const videoFileStorage: VideoStorage = {
  async readInputs(request, signal, sourceSeconds) {
    const media = new Map<string, string>();
    for (const {
      file,
      summary: { fileId, mime },
    } of await inspectInputs(request, signal, sourceSeconds)) {
      signal.throwIfAborted();
      if (!media.has(fileId)) media.set(fileId, `data:${mime};base64,${await file.base64()}`);
    }
    signal.throwIfAborted();
    return media;
  },
  async available(id) {
    const entry = await fileEntryService.findById(id);
    if (entry?.provenance !== 'generated' || entry.mediaType !== 'video/mp4' || !entry.size)
      return false;
    const uri = getInternalFileUri(entry);
    return !!uri && new File(uri).size === entry.size;
  },
  async store(artifact, prompt, ordinal, reserve, signal) {
    const file = new File(Paths.cache, `video-${createOrderedUuid()}.mp4`);
    try {
      await download(artifact, file, signal);
      const entry = await createInternalEntry(
        {
          async create(values, writeSignal) {
            // Reserve the generated id before the managed row can become visible. On restart,
            // adopt an already committed row or fetch missing bytes from the same remote task.
            await reserve(values.id);
            return fileEntryService.create(values, writeSignal);
          },
        },
        {
          source: 'uri',
          uri: file.uri,
          mediaType: 'video/mp4',
          provenance: 'generated',
          aiOperation: 'generate',
          name: readableFilename(prompt, { extension: 'mp4', fallback: 'video', ordinal }),
        },
        signal,
      );
      return entry.id;
    } finally {
      try {
        if (file.exists) file.delete();
      } catch {
        // A private cache cleanup failure does not invalidate a committed library file.
      }
    }
  },
};
