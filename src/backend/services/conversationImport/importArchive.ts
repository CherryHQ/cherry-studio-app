import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { strFromU8 } from 'fflate';

import { extractZipEntries, readZipDirectory } from '@/backend/utils/zipReader';
import { ConversationImportError } from '@/shared/contracts/conversationImport';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { filenameExtension } from '@/shared/data/types/file';
import {
  imageMediaTypeFromExtension,
  imageMediaTypeFromHeader,
} from '@/shared/utils/imageFileTypes';

import { deepseekIndexSchema } from './deepseekFormat';
import { indexJsonRecords } from './jsonRecords';

export const IMPORT_LIMITS = {
  archiveBytes: 1024 * 1024 * 1024,
  expandedBytes: 1024 * 1024 * 1024,
  entries: 65_535,
  // Bound the strings retained in ZIP directories and the cross-file identity index.
  metadataChars: 8 * 1024 * 1024,
  jsonBytes: 32 * 1024 * 1024,
} as const;

const logger = loggerService.withContext('ConversationImport');

function isArchivePath(path: string): boolean {
  return (
    path.length <= 1024 &&
    !path.startsWith('/') &&
    !/[\\:\x00-\x1f]/.test(path) &&
    path.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

export async function readDeepseekJson(
  file: File,
  checkpoint: () => Promise<void> = async () => {},
): Promise<unknown> {
  if (!file.exists) {
    throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
  }
  if (file.size > IMPORT_LIMITS.jsonBytes) {
    throw new ConversationImportError('too-large', { reasonCode: 'too-large' });
  }
  // A deeply nested or extremely dense session can exhaust the heap in JSON.parse
  // even within the original 32 MiB per-file limit. Inspect its shape first.
  const [document] = await indexJsonRecords(file, 1, checkpoint, IMPORT_LIMITS.jsonBytes);
  if (document.oversized)
    throw new ConversationImportError('too-large', { reasonCode: 'too-large' });
  let text: string;
  try {
    text = await file.text();
  } catch (cause) {
    throw new ConversationImportError('invalid', { cause, reasonCode: 'read-failed' });
  }
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new ConversationImportError('invalid', { cause, reasonCode: 'invalid-json' });
  }
}

/** Inspect only a bounded prefix; the archive's is_image remains the image identity. */
export function readDeepseekImageMediaType(file: File, archivePath: string): string {
  const handle = file.open(FileMode.ReadOnly);
  try {
    return (
      imageMediaTypeFromHeader(handle.readBytesSync(Math.min(file.size, 32))) ??
      imageMediaTypeFromExtension(filenameExtension(archivePath.split('/').at(-1) ?? ''))
    );
  } finally {
    handle.close();
  }
}

export type DeepseekArchiveConversation = {
  id: string;
  insertedAt?: number;
  updatedAt?: number;
};

const CONVERSATION_FILE = /^(?:([^/]+)\/)?chat_sessions\/([^/]+)\.json$/;
const HISTORY_FILE = /^(?!__MACOSX\/)(?:[^/]+\/)*conversations(?:[-_.]?\d+)?\.json$/i;

export type ImportArchive = {
  conversations: DeepseekArchiveConversation[];
  files: Map<string, string>;
  archivePrefix: string;
  jsonFiles: string[];
  extractImages?: (paths: ReadonlySet<string>) => Promise<void>;
  unreadableFiles: number;
};

async function extractArchive(
  input: File,
  root: Directory,
  signal: AbortSignal,
  onProgress: (completed: number, total: number) => void,
  imagePaths?: ReadonlySet<string>,
) {
  if (!input.exists || input.size <= 0) throw new ConversationImportError('invalid');
  const size = input.size;
  if (size > IMPORT_LIMITS.archiveBytes) throw new ConversationImportError('too-large');
  const handle = input.open(FileMode.ReadOnly);
  let nameBytes = 0;
  const format = {
    invalid: (reasonCode: ConversationImportError['reasonCode']) =>
      new ConversationImportError('invalid', { reasonCode }),
    decodeName: (bytes: Uint8Array) => {
      nameBytes += bytes.length;
      if (nameBytes > IMPORT_LIMITS.metadataChars) throw new ConversationImportError('too-large');
      try {
        return strFromU8(bytes);
      } catch {
        return null;
      }
    },
    maxNameBytes: 1024,
  };
  const files = new Map<string, string>();
  const candidatesByPrefix = new Map<string, Set<string>>();
  let skippedEntries = 0;
  let unreadableFiles = 0;
  const addCandidate = (name: string) => {
    const match = CONVERSATION_FILE.exec(name);
    if (!match) return;
    const prefix = match[1] ? `${match[1]}/` : '';
    const id = match[2];
    if (!id) return;
    let ids = candidatesByPrefix.get(prefix);
    if (!ids) {
      ids = new Set<string>();
      candidatesByPrefix.set(prefix, ids);
    }
    ids.add(id);
  };
  try {
    const source = {
      size,
      read(offset: number, length: number) {
        handle.offset = offset;
        return handle.readBytesSync(length);
      },
    };
    const directory = readZipDirectory(source, {
      ...format,
      tooLarge: () => new ConversationImportError('too-large'),
      maxRecords: IMPORT_LIMITS.entries,
      maxExpandedBytes: IMPORT_LIMITS.expandedBytes,
      allowDirectories: true,
      checkRecord: () => {},
      onInvalidEntry: (name) => {
        skippedEntries += 1;
        if (name !== undefined) {
          addCandidate(name);
          if (HISTORY_FILE.test(name)) unreadableFiles++;
        }
      },
    });
    for (const { name } of directory.entries) addCandidate(name);
    const hasSessions = candidatesByPrefix.size > 0;
    // DeepSeek session files may reference arbitrary paths. Aggregate exports only need history JSON.
    const entries = directory.entries.filter(({ name }) => {
      if (imagePaths ? !imagePaths.has(name) : !hasSessions && !HISTORY_FILE.test(name))
        return false;
      if (isArchivePath(name)) return true;
      skippedEntries += 1;
      if (HISTORY_FILE.test(name)) unreadableFiles++;
      return false;
    });
    root.create({ intermediates: true });
    let nextEntry = 0;
    await extractZipEntries(
      source,
      { ...directory, entries },
      {
        ...format,
        signal,
        verifyCrc: true,
        onRead: (position) => onProgress(Math.min(position, size), size),
        onInvalidEntry: (name) => {
          skippedEntries += 1;
          if (HISTORY_FILE.test(name)) unreadableFiles++;
          const uri = files.get(name);
          files.delete(name);
          if (uri !== undefined) {
            try {
              new File(uri).delete();
            } catch {
              // The import finalizer also removes the entire staging directory.
            }
          }
        },
        open: (entry) => {
          const file = new File(root, `entry-${++nextEntry}`);
          file.create();
          const output = file.open(FileMode.WriteOnly);
          files.set(entry.name, file.uri);
          return {
            write: (chunk) => {
              if (Paths.availableDiskSpace < chunk.length + 32 * 1024 * 1024) {
                throw new ConversationImportError('disk-space');
              }
              output.writeBytesSync(chunk);
            },
            close: () => output.close(),
          };
        },
      },
    );
  } finally {
    handle.close();
  }
  signal.throwIfAborted();
  return { files, candidatesByPrefix, skippedEntries, unreadableFiles };
}

/** Unique staging paths prevent collisions across identically named files and archives. */
export async function unpackArchive(
  input: File,
  root: Directory,
  signal: AbortSignal,
  onProgress: (completed: number, total: number) => void,
  checkpoint: () => Promise<void> = async () => {},
): Promise<ImportArchive> {
  const extracted = await extractArchive(input, root, signal, onProgress);
  const { files, candidatesByPrefix, unreadableFiles } = extracted;
  let { skippedEntries } = extracted;
  let archivePrefix = '';
  let candidateIds = new Set<string>();
  if (candidatesByPrefix.has('')) {
    archivePrefix = '';
    candidateIds = candidatesByPrefix.get('')!;
  } else if (candidatesByPrefix.size === 1) {
    const [onlyPrefix, ids] = candidatesByPrefix.entries().next().value!;
    archivePrefix = onlyPrefix;
    candidateIds = ids;
  } else if (candidatesByPrefix.size > 1) {
    // Prefer the prefix with the most candidate sessions if nested folders differ unexpectedly.
    for (const [prefix, ids] of candidatesByPrefix) {
      if (ids.size > candidateIds.size) {
        archivePrefix = prefix;
        candidateIds = ids;
      }
    }
  }
  const conversations = new Map<string, DeepseekArchiveConversation>();
  const indexUri = files.get(`${archivePrefix}chat_session_index.json`);
  if (indexUri !== undefined && candidateIds.size > 0) {
    try {
      const index = deepseekIndexSchema.parse(
        await readDeepseekJson(new File(indexUri), checkpoint),
      );
      for (const item of index)
        if (candidateIds.has(item.id) && !conversations.has(item.id))
          conversations.set(item.id, {
            id: item.id,
            insertedAt: item.inserted_at,
            updatedAt: item.updated_at,
          });
    } catch (error) {
      if (!(error instanceof ConversationImportError)) throw error;
      // An unreadable index only loses its timestamps; the conversation files remain.
      skippedEntries += 1;
    }
  }
  for (const id of candidateIds) if (!conversations.has(id)) conversations.set(id, { id });
  const jsonFiles = conversations.size
    ? []
    : [...files].filter(([name]) => HISTORY_FILE.test(name)).map(([, uri]) => uri);
  if (jsonFiles.length > 0) {
    const name = files.keys().next().value!;
    archivePrefix = name.slice(0, name.lastIndexOf('/') + 1);
  }
  if (skippedEntries > 0)
    logger.warn('Conversation import skipped archive entries', {
      phase: 'archive',
      skippedEntries,
    });
  if (conversations.size === 0 && jsonFiles.length === 0) {
    throw new ConversationImportError('unsupported');
  }
  return {
    conversations: [...conversations.values()],
    files,
    archivePrefix,
    jsonFiles,
    unreadableFiles,
    // Legacy DeepSeek uses the same history filename as ChatGPT and Claude. Only
    // revisit its ZIP after seeing actual image references in the conversation.
    extractImages: jsonFiles.length
      ? async (paths) => {
          const staged = await extractArchive(
            input,
            new Directory(root, 'images'),
            signal,
            () => {},
            paths,
          );
          for (const [path, uri] of staged.files) files.set(path, uri);
        }
      : undefined,
  };
}
