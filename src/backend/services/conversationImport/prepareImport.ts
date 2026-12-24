import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { copyAsync } from 'expo-file-system/legacy';

import {
  ConversationImportError,
  type ConversationImportFile,
  type ConversationImportOptions,
  type ConversationImportSummary,
  type ConversationSource,
} from '@/shared/contracts/conversationImport';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import { MAX_MESSAGE_PARTS } from './conversation';
import { deepseekConversation } from './deepseekConversation';
import { deepseekConversationSchema } from './deepseekFormat';
import { parseHistory, type ParsedHistory } from './historyFormats';
import {
  type DeepseekArchiveConversation,
  IMPORT_LIMITS,
  type ImportArchive,
  readDeepseekJson,
  unpackArchive,
} from './importArchive';
import { indexJsonRecords, type JsonRange, readJsonRecord } from './jsonRecords';

export type ImportContext = ConversationImportOptions & {
  skippedConversations: number;
  reasons: Map<NonNullable<ConversationImportError['reasonCode']>, number>;
  source?: ConversationSource;
};

export function timeSlice(signal: AbortSignal) {
  let started = Date.now();
  return async () => {
    signal.throwIfAborted();
    if (Date.now() - started < 25) return;
    await yieldToRuntime();
    signal.throwIfAborted();
    started = Date.now();
  };
}

export function recordSkip(ctx: ImportContext, error: ConversationImportError) {
  const reason = error.reasonCode ?? (error.code === 'too-large' ? 'too-large' : 'schema-invalid');
  ctx.skippedConversations++;
  ctx.reasons.set(reason, (ctx.reasons.get(reason) ?? 0) + 1);
}

export function readError(ctx: ImportContext, empty: boolean) {
  const reasonCode = [...ctx.reasons].sort((a, b) => b[1] - a[1])[0]?.[0];
  return new ConversationImportError(
    empty
      ? 'empty'
      : reasonCode === 'too-large' && ctx.reasons.size === 1
        ? 'too-large'
        : 'invalid',
    { reasonCode },
  );
}

type Candidate =
  | {
      uri: string;
      range: JsonRange;
      archive?: ImportArchive;
    }
  | {
      uri?: string;
      index: DeepseekArchiveConversation;
      archive: ImportArchive;
    };

type PreparedItem = {
  candidate: Candidate;
  messages: number;
  missingAttachments: number;
  omittedParts: number;
  hasImages: boolean;
};

export type PreparedImport = {
  preview: ConversationImportSummary;
  items: PreparedItem[];
};

export function imageUri(candidate: Candidate, path: string) {
  if (!candidate.archive) return undefined;
  const { files, archivePrefix } = candidate.archive;
  return files.get(path) ?? files.get(archivePrefix + path);
}

export async function readCandidate(
  candidate: Candidate,
  checkpoint: () => Promise<void>,
): Promise<ParsedHistory> {
  if (!candidate.uri) throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
  const file = new File(candidate.uri);
  if ('range' in candidate) return parseHistory(readJsonRecord(file, candidate.range));
  const result = deepseekConversationSchema.safeParse(await readDeepseekJson(file, checkpoint));
  if (!result.success)
    throw new ConversationImportError('invalid', { reasonCode: 'schema-invalid' });
  const conversation = deepseekConversation(result.data, candidate.index);
  if (result.data.messages.length && !conversation.messages.length) {
    throw new ConversationImportError('empty', { reasonCode: 'no-usable-message' });
  }
  return { source: 'deepseek', id: candidate.index.id, conversation };
}

function isZip(file: File) {
  const handle = file.open(FileMode.ReadOnly);
  try {
    const bytes = handle.readBytesSync(2);
    return bytes[0] === 80 && bytes[1] === 75;
  } finally {
    handle.close();
  }
}

async function stageProviderFile(input: ConversationImportFile, target: File, signal: AbortSignal) {
  // A provider may only expose a pipe. Opening a random-access handle or querying its
  // size can fail or consume the stream. The native copier reads it off the UI thread.
  const reserve = IMPORT_LIMITS.diskReserveBytes;
  if (Paths.availableDiskSpace < (input.size ?? 0) + reserve)
    throw new ConversationImportError('disk-space');
  try {
    await copyAsync({ from: input.uri, to: target.uri });
  } catch (cause) {
    signal.throwIfAborted();
    if (Paths.availableDiskSpace < reserve || /ENOSPC|no space left/i.test(String(cause)))
      throw new ConversationImportError('disk-space', { cause });
    throw new ConversationImportError('invalid', { cause, reasonCode: 'read-failed' });
  }
  signal.throwIfAborted();
  if (Paths.availableDiskSpace < reserve) throw new ConversationImportError('disk-space');
}

async function collectCandidates(
  files: readonly ConversationImportFile[],
  root: Directory,
  ctx: ImportContext,
  link: boolean,
) {
  const candidates: Candidate[] = [];
  const stagedArchives: File[] = [];
  const jsonFiles: { uri: string; archive?: ImportArchive }[] = [];
  let retainedEntries = 0;
  let metadataChars = 0;
  let unreadableFiles = 0;
  let firstError: ConversationImportError | undefined;
  const failed = (cause: unknown) => {
    ctx.signal.throwIfAborted();
    if (
      !(cause instanceof ConversationImportError) ||
      cause.code === 'disk-space' ||
      cause.code === 'too-large'
    )
      throw cause;
    firstError ??= cause;
    unreadableFiles++;
  };
  const slice = timeSlice(ctx.signal);
  let lastPercent = -1;
  const reading = (ratio: number) => {
    const completed = Math.floor(100 * ratio);
    if (completed === lastPercent) return;
    lastPercent = completed;
    ctx.onProgress({ phase: 'reading', completed, total: 100 });
  };
  reading(0);
  for (const [i, input] of files.entries()) {
    await slice();
    const provider = input.uri.startsWith('content://');
    const file = provider ? new File(root, `input-${i}`) : new File(input.uri);
    try {
      if (provider) await stageProviderFile(input, file, ctx.signal);
      if (!file.exists || file.size <= 0)
        throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
      if (link || isZip(file)) {
        if (provider) stagedArchives.push(file);
        const archive = await unpackArchive(
          file,
          new Directory(root, `archive-${i}`),
          ctx.signal,
          (done, total) => reading((0.5 * (i + done / total)) / files.length),
          slice,
        );
        retainedEntries += archive.files.size;
        for (const name of archive.files.keys()) metadataChars += name.length;
        if (retainedEntries > IMPORT_LIMITS.entries || metadataChars > IMPORT_LIMITS.metadataChars)
          throw new ConversationImportError('too-large');
        unreadableFiles += archive.unreadableFiles;
        for (const index of archive.conversations) {
          const path = `chat_sessions/${index.id}.json`;
          candidates.push({ uri: archive.files.get(archive.archivePrefix + path), index, archive });
        }
        for (const json of archive.jsonFiles) jsonFiles.push({ uri: json, archive });
      } else if (provider) {
        jsonFiles.push({ uri: file.uri });
      } else {
        // The picker owns its copy. Freeze our own file before scanning offsets for confirmation.
        if (Paths.availableDiskSpace < file.size + IMPORT_LIMITS.diskReserveBytes)
          throw new ConversationImportError('disk-space');
        const snapshot = new File(root, `input-${i}.json`);
        await file.copy(snapshot);
        jsonFiles.push({ uri: snapshot.uri });
      }
    } catch (error) {
      failed(error);
    }
    if (candidates.length + jsonFiles.length > IMPORT_LIMITS.entries)
      throw new ConversationImportError('too-large');
    reading((0.5 * (i + 1)) / files.length);
  }
  for (const [i, { uri, archive }] of jsonFiles.entries()) {
    const file = new File(uri);
    const size = file.size;
    try {
      if (!file.exists || !size)
        throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
      const ranges = await indexJsonRecords(
        file,
        IMPORT_LIMITS.entries - candidates.length,
        async (bytes) => {
          await slice();
          reading(0.5 + (0.5 * (i + bytes / size)) / jsonFiles.length);
        },
      );
      if (!ranges.length) throw new ConversationImportError('empty');
      for (const range of ranges) candidates.push({ uri, range, archive });
    } catch (error) {
      failed(error);
    }
  }
  reading(1);
  if (!candidates.length) throw firstError ?? new ConversationImportError('unsupported');
  return { candidates, unreadableFiles, metadataChars, stagedArchives };
}

/** Only compare matching source identities, and never retain a conversation body for deduplication. */
async function sameRecord(left: Candidate, right: Candidate, slice: () => Promise<void>) {
  if (!left.uri || !right.uri) return false;
  const a = new File(left.uri);
  const b = new File(right.uri);
  const ar = 'range' in left ? left.range : { offset: 0, length: a.size };
  const br = 'range' in right ? right.range : { offset: 0, length: b.size };
  if (ar.length !== br.length) return false;
  const ah = a.open(FileMode.ReadOnly);
  try {
    const bh = b.open(FileMode.ReadOnly);
    try {
      for (let i = 0; i < ar.length; i += 65536) {
        await slice();
        ah.offset = ar.offset + i;
        bh.offset = br.offset + i;
        const length = Math.min(65536, ar.length - i);
        const bytes = ah.readBytesSync(length);
        const other = bh.readBytesSync(length);
        if (
          bytes.length !== length ||
          other.length !== length ||
          bytes.some((v, k) => v !== other[k])
        )
          return false;
      }
      return true;
    } finally {
      bh.close();
    }
  } finally {
    ah.close();
  }
}

export async function prepareImport(
  files: readonly ConversationImportFile[],
  root: Directory,
  ctx: ImportContext,
  link = false,
): Promise<PreparedImport> {
  const collected = await collectCandidates(files, root, ctx, link);
  const { candidates, unreadableFiles } = collected;
  let { metadataChars } = collected;
  const pendingImages = new Map<ImportArchive, Set<string>>();
  let requestedImages = 0;
  const countMetadata = (key: string) => {
    metadataChars += key.length;
    if (metadataChars > IMPORT_LIMITS.metadataChars) throw new ConversationImportError('too-large');
  };
  const slice = timeSlice(ctx.signal);
  const included = new Set<PreparedItem>();
  const identities = new Map<string, PreparedItem | null>();
  let duplicateConversations = 0;
  let conflictingConversations = 0;
  let readable = false;
  let lastPercent = -1;
  for (const [i, candidate] of candidates.entries()) {
    await slice();
    const percent = Math.floor((100 * i) / candidates.length);
    if (percent !== lastPercent) {
      ctx.onProgress({ phase: 'checking', completed: i, total: candidates.length });
      lastPercent = percent;
    }
    let parsed: ParsedHistory;
    try {
      parsed = await readCandidate(candidate, slice);
    } catch (error) {
      if (!(error instanceof ConversationImportError)) throw error;
      if (error.code === 'empty') readable = true;
      recordSkip(ctx, error);
      continue;
    }
    const { source, conversation, id } = parsed;
    if (link && source !== 'deepseek') throw new ConversationImportError('unsupported');
    if (ctx.source && ctx.source !== source) throw new ConversationImportError('mixed-sources');
    ctx.source = source;
    readable = true;
    if (conversation.messages.some((message) => message.parts.length > MAX_MESSAGE_PARTS)) {
      recordSkip(ctx, new ConversationImportError('too-large'));
      continue;
    }
    if (!conversation.messages.length && 'range' in candidate) {
      recordSkip(ctx, new ConversationImportError('empty', { reasonCode: 'no-usable-message' }));
      continue;
    }
    const item: PreparedItem = {
      candidate,
      messages: conversation.messages.length,
      omittedParts: conversation.omittedParts,
      missingAttachments: 0,
      hasImages: false,
    };
    for (const message of conversation.messages) {
      for (const part of message.parts) {
        if (part.type !== 'attachment') continue;
        if (!part.imagePath || !candidate.archive) {
          item.missingAttachments++;
          continue;
        }
        const { archive } = candidate;
        if (archive.extractImages && part.imagePath.length <= 1024) {
          const paths = pendingImages.get(archive) ?? new Set<string>();
          pendingImages.set(archive, paths);
          for (const path of [part.imagePath, archive.archivePrefix + part.imagePath]) {
            if (paths.has(path)) continue;
            countMetadata(path);
            paths.add(path);
            if (++requestedImages > IMPORT_LIMITS.entries)
              throw new ConversationImportError('too-large');
          }
          item.hasImages = true;
        } else if (imageUri(candidate, part.imagePath)) item.hasImages = true;
        else item.missingAttachments++;
      }
    }
    if (id) {
      if (id.length > 1024) {
        recordSkip(ctx, new ConversationImportError('invalid', { reasonCode: 'schema-invalid' }));
        continue;
      }
      const previous = identities.get(id);
      if (previous !== undefined) {
        if (previous && (await sameRecord(previous.candidate, candidate, slice)))
          duplicateConversations++;
        else {
          if (previous) {
            included.delete(previous);
            identities.set(id, null);
            conflictingConversations++;
          }
          conflictingConversations++;
        }
        continue;
      }
      countMetadata(id);
      identities.set(id, item);
    }
    included.add(item);
  }
  const items = [...included];
  const messages = items.reduce((sum, item) => sum + item.messages, 0);
  if (!ctx.source || !messages) {
    if (conflictingConversations) throw new ConversationImportError('conflict');
    throw readError(ctx, readable);
  }
  for (const [archive, paths] of pendingImages) {
    await slice();
    await archive.extractImages?.(paths);
  }
  // Only extracted entries are needed from this point through confirmation.
  for (const file of collected.stagedArchives) {
    try {
      file.delete();
    } catch {
      // The session finalizer also removes the entire private directory.
    }
  }
  for (const item of items) {
    const { candidate } = item;
    if (!item.hasImages || !candidate.archive?.extractImages) continue;
    await slice();
    const { conversation } = await readCandidate(candidate, slice);
    item.hasImages = false;
    item.missingAttachments = 0;
    for (const message of conversation.messages) {
      for (const part of message.parts) {
        if (part.type !== 'attachment') continue;
        if (part.imagePath && imageUri(candidate, part.imagePath)) item.hasImages = true;
        else item.missingAttachments++;
      }
    }
  }
  ctx.onProgress({ phase: 'checking', completed: candidates.length, total: candidates.length });
  return {
    items,
    preview: {
      source: ctx.source,
      files: files.length,
      sessions: items.length,
      messages,
      omittedParts: items.reduce((sum, item) => sum + item.omittedParts, 0),
      missingAttachments: items.reduce((sum, item) => sum + item.missingAttachments, 0),
      duplicateConversations,
      conflictingConversations,
      unreadableFiles,
      oversizedConversations: ctx.reasons.get('too-large') ?? 0,
      skippedConversations: ctx.skippedConversations,
    },
  };
}
