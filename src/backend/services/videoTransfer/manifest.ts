import { redactSecrets } from '@/backend/utils/redactSecrets';
import {
  VideoTransferSchema,
  type TransferMember,
  type VideoTransfer,
  type VideoTransferReview,
} from '@/shared/contracts/videoTransfer';
import type { Creation } from '@/shared/data/types/creation';
import type { FileEntry } from '@/shared/data/types/file';

const extensions: Readonly<Record<string, string>> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-m4v': 'm4v',
  'video/x-matroska': 'mkv',
  'video/3gpp': '3gp',
  'video/x-msvideo': 'avi',
  'video/ogg': 'ogv',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

function portablePrompt(text: string) {
  // Omit the entire prompt when a path or credential is present. Never copy transport records.
  if (
    redactSecrets(text) !== text ||
    /[\\/]|\b(?:password|secret|authorization|api[_ -]?key|token|signature)\s*["']?\s*[:=]/i.test(
      text,
    )
  )
    return;
  return text;
}

export async function describeTransfer(
  request: VideoTransfer,
  read: (id: string) => Promise<Pick<FileEntry, 'id' | 'updatedAt' | 'size' | 'mediaType'>>,
  receipt: (outputId: string) => Promise<Creation | null>,
): Promise<VideoTransferReview> {
  const { composition, prompts, references, originals } = VideoTransferSchema.parse(request);
  const { ratio, resolution, fit, clips } = composition;
  const members: TransferMember[] = [];
  const media = new Map<string, TransferMember>();
  async function describe(id: string, role: 'source' | 'reference') {
    const known = media.get(id);
    if (known) return known;
    const { id: fileId, size, mediaType, updatedAt } = await read(id);
    const type = mediaType.split(';')[0].trim().toLowerCase();
    if (
      fileId !== id ||
      !size ||
      !Object.hasOwn(extensions, type) ||
      (role === 'source' && !type.startsWith('video/'))
    )
      throw new Error('Invalid media');
    const name = `${role}-${String(media.size + 1).padStart(3, '0')}.${extensions[type]}`;
    const entry = { fileId, size, updatedAt, mediaType: type, name };
    media.set(id, entry);
    if (role === 'reference' || originals) members.push(entry);
    return entry;
  }
  const inputs = new Set(clips.map((clip) => clip.fileId));
  for (const id of inputs) await describe(id, 'source');

  let omittedPrompts = 0;
  const sources = [];
  for (const id of inputs) {
    const row = prompts || references ? await receipt(id) : null;
    const owner = row?.kind === 'video' && row.files.output.includes(id) ? row : null;
    const prompt = prompts && owner ? portablePrompt(owner.prompt) : undefined;
    if (prompts && !prompt) omittedPrompts++;
    const related: string[] = [];
    if (references && owner) {
      for (const entryId of [...owner.files.input].sort()) {
        const member = await describe(entryId, 'reference');
        // A reused source must still require the originals opt-in.
        if (originals || !inputs.has(entryId)) related.push(member.name);
      }
    }
    sources.push({
      name: media.get(id)!.name,
      included: originals,
      ...(prompt ? { prompt } : {}),
      ...(related.length ? { references: related } : {}),
    });
  }
  const json = JSON.stringify(
    {
      version: 1,
      canvas: { ratio, resolution, fit },
      sources,
      sequence: clips.map(({ fileId, inMs, outMs, muted }) => ({
        source: media.get(fileId)!.name,
        inMs,
        outMs,
        muted,
      })),
    },
    null,
    2,
  );
  return { json, members, omittedPrompts };
}
