import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { DbService } from '@/backend/data/db/DbService';
import {
  agentSessionMessageTable,
  agentSessionTable,
  createOrderedUuid,
} from '@/backend/data/db/schemas';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import type { AgentService } from '@/backend/data/services/AgentService';
import { FileEntryService } from '@/backend/data/services/FileEntryService';
import { writeAgentSessionMessagePartsByIdTx } from '@/backend/data/services/utils/agentSessionMessageParts';
import { createAgentData } from '@/backend/services/agents/agentData';
import { downloadFile, FileDownloadError } from '@/backend/services/download';
import { discardInternalEntries } from '@/backend/services/file/fileStorage';
import { importManagedFile } from '@/backend/services/file/importManagedFile';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import type { CloudState } from '@/shared/contracts/cloud';
import {
  DeepseekImportError,
  type DeepseekImportModule,
  type DeepseekImportResult,
} from '@/shared/contracts/deepseekImport';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { DEEPSEEK_AGENT_AVATAR } from '@/shared/data/types/agent';
import { type FileEntry, SafeNameSchema } from '@/shared/data/types/file';
import { parseDeepseekExportUrl } from '@/shared/utils/deepseekExportUrl';

import type { DeepseekArchiveConversation } from './deepseekArchive';
import { convertDeepseekConversation, deepseekFileKey } from './deepseekConversation';
import {
  DEEPSEEK_IMPORT_LIMITS,
  type DeepseekConversation,
  deepseekConversationSchema,
  type LegacyDeepseekConversation,
  parseLegacyDeepseekConversations,
} from './deepseekFormat';

const logger = loggerService.withContext('DeepseekImport');
const MAX_DOWNLOAD_RATE_LIMIT_RETRIES = 2;
const INITIAL_DOWNLOAD_RETRY_DELAY_MS = 1_500;
const MAX_LOCAL_RETRY_DELAY_MS = 30_000;
const MAX_SERVER_RETRY_AFTER_MS = 60_000;

type ConversationReadReason =
  | 'missing-file'
  | 'too-large'
  | 'read-failed'
  | 'invalid-json'
  | 'schema-invalid';
type ConversationSkipReason = ConversationReadReason | 'no-usable-message';
type ConversationReadResult =
  | { ok: true; data: DeepseekConversation }
  | { ok: false; reason: ConversationReadReason };

function dominantSkipReason<T extends ConversationSkipReason>(
  counts: ReadonlyMap<T, number>,
): T | undefined {
  let bestReason: T | undefined;
  let bestCount = 0;
  for (const [reason, count] of counts) {
    if (count > bestCount) {
      bestReason = reason;
      bestCount = count;
    }
  }
  return bestReason;
}

export function defaultDownloadRetryDelayMs(attempt: number, retryAfterMs?: number): number | null {
  if (retryAfterMs !== undefined) {
    return retryAfterMs <= MAX_SERVER_RETRY_AFTER_MS ? retryAfterMs : null;
  }
  return Math.min(MAX_LOCAL_RETRY_DELAY_MS, INITIAL_DOWNLOAD_RETRY_DELAY_MS * 2 ** attempt);
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function loadDeepseekArchive() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy heavy archive extractor load
  return require('./deepseekArchive') as typeof import('./deepseekArchive');
}

/** Composition owns cancellation and joins accepted work before its database is closed. */
export class DeepseekImportRuntime implements DeepseekImportModule {
  private readonly files: FileEntryService;
  private readonly agents: AgentService;
  private pending: Promise<DeepseekImportResult> | undefined;
  private controller: AbortController | undefined;
  private stopped = false;

  private readonly retryDelayMs: (attempt: number, retryAfterMs?: number) => number | null;

  constructor(
    private readonly dbService: DbService,
    preference: PreferenceService,
    options?: {
      cloudState?: () => CloudState;
      retryDelayMs?: (attempt: number, retryAfterMs?: number) => number | null;
    },
  ) {
    this.files = new FileEntryService(dbService);
    this.agents = createAgentData(dbService, preference, options?.cloudState);
    this.retryDelayMs = options?.retryDelayMs ?? defaultDownloadRetryDelayMs;
  }

  hasPendingStorageWork = () => this.pending !== undefined;

  importFromUrl: DeepseekImportModule['importFromUrl'] = (input, options) => {
    if (this.pending || this.stopped || storageMutationGate.isFrozen) {
      logger.warn('DeepSeek import failed', { phase: 'admission', code: 'busy' });
      return Promise.reject(new DeepseekImportError('busy'));
    }
    this.controller = new AbortController();
    const linked = linkAbortSignals([this.controller.signal, options.signal]);
    const promise = this.run(input, linked.signal, options.onProgress).finally(() => {
      linked.dispose();
      this.controller = undefined;
      this.pending = undefined;
    });
    this.pending = promise;
    return promise;
  };

  dispose = async () => {
    this.stopped = true;
    this.controller?.abort();
    await this.pending?.catch(() => {});
  };

  private async run(
    input: string,
    signal: AbortSignal,
    report: Parameters<DeepseekImportModule['importFromUrl']>[1]['onProgress'],
  ): Promise<DeepseekImportResult> {
    const root = new Directory(Paths.cache, `deepseek-import-${randomUUID()}`);
    const importedFiles = new Map<string, FileEntry>();
    const usedFileIds = new Set<string>();
    let committed = false;
    let phase: 'link' | 'download' | 'archive' | 'conversation' | 'write' = 'link';
    let skippedConversations = 0;
    let candidateConversations = 0;
    let extractedConversations = 0;
    const skipReasons = new Map<ConversationSkipReason, number>();
    const recordSkip = (reason: ConversationSkipReason) => {
      skippedConversations += 1;
      skipReasons.set(reason, (skipReasons.get(reason) ?? 0) + 1);
    };
    const progress: typeof report = (value) => {
      try {
        report(value);
      } catch {
        /* A view cannot change the import outcome. */
      }
    };
    try {
      signal.throwIfAborted();
      const url = parseDeepseekExportUrl(input);
      phase = 'download';
      root.create({ intermediates: true });
      const archive = new File(root, 'export.zip');
      progress({ phase: 'downloading', completed: 0, total: null });
      await this.downloadArchive(url, archive.uri, signal, progress);
      signal.throwIfAborted();
      phase = 'archive';
      progress({ phase: 'reading', completed: 0, total: archive.size });
      let percentage = -1;
      const contents = new Directory(root, 'contents');
      const { unpackDeepseekArchive } = loadDeepseekArchive();
      const {
        conversations,
        files,
        archivePrefix = '',
        legacyConversationsUri,
      } = await unpackDeepseekArchive(archive, contents, signal, (completed, total) => {
        const next = Math.floor((completed / total) * 100);
        if (next !== percentage) {
          percentage = next;
          progress({ phase: 'reading', completed, total });
        }
      });
      phase = 'conversation';
      const resolveArchiveFile = (path: string) =>
        files.get(path) ?? (archivePrefix ? files.get(`${archivePrefix}${path}`) : undefined);
      const slice = createTimeSlice(signal);
      let legacyById: Map<string, LegacyDeepseekConversation> | undefined;
      let archiveConversations = conversations;
      if (archiveConversations.length === 0 && legacyConversationsUri !== undefined) {
        const rawLegacy = await loadDeepseekArchive().readDeepseekJson(
          new File(legacyConversationsUri),
        );
        const parsedLegacy = parseLegacyDeepseekConversations(rawLegacy);
        if (parsedLegacy.length === 0) {
          throw new DeepseekImportError('unsupported');
        }
        legacyById = new Map(parsedLegacy.map((entry) => [entry.id, entry]));
        archiveConversations = parsedLegacy.map(({ id, insertedAt, updatedAt }) => ({
          id,
          insertedAt,
          updatedAt,
        }));
      }
      candidateConversations = archiveConversations.length;
      extractedConversations = legacyById
        ? legacyById.size
        : archiveConversations.filter(
            (item) => resolveArchiveFile(`chat_sessions/${item.id}.json`) !== undefined,
          ).length;
      const readItemConversation = (item: DeepseekArchiveConversation) => {
        if (legacyById) {
          const legacy = legacyById.get(item.id);
          return legacy
            ? Promise.resolve<ConversationReadResult>({ ok: true, data: legacy.conversation })
            : Promise.resolve<ConversationReadResult>({ ok: false, reason: 'missing-file' });
        }
        return this.readConversation(resolveArchiveFile(`chat_sessions/${item.id}.json`));
      };
      const readable: { item: DeepseekArchiveConversation; hadMessages: boolean }[] = [];
      let hasReadableConversation = false;
      let hasMessages = false;
      for (const item of archiveConversations) {
        await slice();
        const readResult = await readItemConversation(item);
        if (!readResult.ok) {
          recordSkip(readResult.reason);
          continue;
        }
        const conversation = readResult.data;
        hasReadableConversation = true;
        // A nonempty tree needs a question to keep any answers. A truly empty list is valid.
        if (conversation.messages.length > 0) {
          if (!conversation.messages.some((message) => message.role === 'USER')) {
            recordSkip('no-usable-message');
            continue;
          }
          hasMessages = true;
        }
        readable.push({ item, hadMessages: conversation.messages.length > 0 });
        for (const message of conversation.messages) {
          for (const fragment of message.fragments) {
            if (fragment.type !== 'FILE') continue;
            for (const file of fragment.files) {
              if (!file.is_image || !file.export_path) continue;
              const sourceUri = resolveArchiveFile(file.export_path);
              if (sourceUri === undefined) continue;
              const key = deepseekFileKey(item.id, file);
              if (importedFiles.has(key)) continue;
              await slice();
              storageMutationGate.assertWritable();
              try {
                const entry = await importManagedFile(
                  this.files,
                  {
                    uri: sourceUri,
                    name: attachmentName(file.file_name, file.export_path),
                    mediaType: loadDeepseekArchive().readDeepseekImageMediaType(
                      new File(sourceUri),
                      file.export_path,
                    ),
                  },
                  signal,
                );
                importedFiles.set(key, entry);
              } catch {
                signal.throwIfAborted();
                // The message keeps the attachment's name as text, like a file absent from the export.
              }
            }
          }
        }
      }
      if (!hasReadableConversation) {
        const dominantReason = dominantSkipReason(skipReasons);
        if (dominantReason === 'too-large' && skipReasons.size === 1) {
          throw new DeepseekImportError('too-large', { reasonCode: 'too-large' });
        }
        throw new DeepseekImportError('invalid', { reasonCode: dominantReason });
      }
      if (!hasMessages) {
        throw new DeepseekImportError('empty', { reasonCode: dominantSkipReason(skipReasons) });
      }
      phase = 'write';
      progress({ phase: 'importing', completed: 0, total: readable.length });
      const now = Date.now();
      // One transaction keeps the import atomic. Other writes wait for it but are not blocked
      // forever: the loop yields to the app regularly and leaving the page cancels and rolls back.
      const result = await this.dbService.withWriteTx(async (tx) => {
        signal.throwIfAborted();
        storageMutationGate.assertWritable();
        const agent = await this.agents.createTx(tx, {
          name: 'DeepSeek',
          avatar: DEEPSEEK_AGENT_AVATAR,
        });
        let missingAttachments = 0;
        let sessions = 0;
        let messages = 0;
        let completed = 0;
        let writeReadFailedWithMessages = 0;
        const writeReadReasons = new Map<ConversationReadReason, number>();
        for (const { item, hadMessages } of readable) {
          await slice();
          const readResult = await readItemConversation(item);
          progress({ phase: 'importing', completed: ++completed, total: readable.length });
          if (!readResult.ok) {
            if (hadMessages) {
              writeReadFailedWithMessages += 1;
              writeReadReasons.set(
                readResult.reason,
                (writeReadReasons.get(readResult.reason) ?? 0) + 1,
              );
            }
            recordSkip(readResult.reason);
            continue;
          }
          const conversation = readResult.data;
          const converted = convertDeepseekConversation(conversation, {
            agentId: agent.id,
            conversationId: item.id,
            insertedAt: item.insertedAt,
            updatedAt: item.updatedAt,
            now,
            files: importedFiles,
            createId: createOrderedUuid,
          });
          if (conversation.messages.length > 0 && converted.messages.length === 0) {
            recordSkip('no-usable-message');
            continue;
          }
          signal.throwIfAborted();
          await tx.insert(agentSessionTable).values(converted.session);
          // Stay under SQLite's historical bound on statement parameters.
          for (let offset = 0; offset < converted.messages.length; offset += 40) {
            await slice();
            const batch = converted.messages.slice(offset, offset + 40);
            await tx
              .insert(agentSessionMessageTable)
              .values(batch.map(({ parts: _parts, ...message }) => message));
            for (const { id, sessionId, createdAt, parts } of batch) {
              await writeAgentSessionMessagePartsByIdTx(tx, {
                sessionId,
                messageId: id,
                parts,
                timestampMs: createdAt,
                updateSearchableText: false,
              });
              if (importedFiles.size > 0) {
                for (const part of parts)
                  if (part.type === 'file') usedFileIds.add(part.fileEntryId);
              }
            }
          }
          missingAttachments += converted.missingAttachments;
          messages += converted.messages.length;
          sessions += 1;
        }
        signal.throwIfAborted();
        if (messages === 0) {
          if (writeReadFailedWithMessages > 0) {
            const dominantWriteReason = dominantSkipReason(writeReadReasons);
            if (dominantWriteReason === 'too-large' && writeReadReasons.size === 1) {
              throw new DeepseekImportError('too-large', { reasonCode: 'too-large' });
            }
            throw new DeepseekImportError('invalid', { reasonCode: dominantWriteReason });
          }
          throw new DeepseekImportError('empty', { reasonCode: dominantSkipReason(skipReasons) });
        }
        return {
          agentId: agent.id,
          sessions,
          messages,
          missingAttachments,
          skippedConversations: archiveConversations.length - sessions,
        };
      });
      committed = true;
      publishDataApiChanges(['/agents', `/agents/${result.agentId}`, '/agent-sessions']);
      if (result.skippedConversations > 0 || result.missingAttachments > 0)
        logger.warn('DeepSeek import completed with skips', {
          importedConversations: result.sessions,
          skippedConversations: result.skippedConversations,
          missingAttachments: result.missingAttachments,
          reasonCode: result.skippedConversations > 0 ? dominantSkipReason(skipReasons) : undefined,
        });
      return result;
    } catch (cause) {
      if (signal.aborted) throw signal.reason;
      const error =
        cause instanceof DeepseekImportError
          ? cause
          : cause instanceof FileDownloadError
            ? cause.reason === 'oversized'
              ? new DeepseekImportError('too-large', { cause })
              : cause.reason === 'disk-space'
                ? new DeepseekImportError('disk-space', { cause })
                : new DeepseekImportError('download', {
                    cause,
                    ...(cause.statusCode === 429 ? { reasonCode: 'rate-limited' as const } : {}),
                  })
            : new DeepseekImportError('failed', { cause });
      logger.warn('DeepSeek import failed', {
        phase: error.code === 'empty' ? 'conversation' : phase,
        code: error.code,
        reasonCode: error.reasonCode,
        statusCode: cause instanceof FileDownloadError ? cause.statusCode : undefined,
        skippedConversations: skippedConversations > 0 ? skippedConversations : undefined,
        candidateConversations: candidateConversations > 0 ? candidateConversations : undefined,
        extractedConversations: candidateConversations > 0 ? extractedConversations : undefined,
      });
      throw error;
    } finally {
      const discardedFiles = [...importedFiles.values()].filter(
        (entry) => !committed || !usedFileIds.has(entry.id),
      );
      if (discardedFiles.length > 0) await discardInternalEntries(this.files, discardedFiles);
      try {
        if (root.exists) root.delete();
      } catch (error) {
        logger.warn('Failed to remove import staging', error as Error);
      }
    }
  }

  private async downloadArchive(
    url: string,
    destination: string,
    signal: AbortSignal,
    progress: Parameters<DeepseekImportModule['importFromUrl']>[1]['onProgress'],
  ) {
    for (let attempt = 0; ; attempt++) {
      try {
        await downloadFile({
          url,
          destination,
          validation: 'caller',
          maxBytes: DEEPSEEK_IMPORT_LIMITS.archiveBytes,
          timeoutMs: 10 * 60 * 1000,
          signal,
          onProgress: (value) => {
            if (value.status === 'downloading')
              progress({
                phase: 'downloading',
                completed: value.receivedBytes,
                total: value.totalBytes,
              });
          },
        });
        return;
      } catch (error) {
        signal.throwIfAborted();
        if (
          !(error instanceof FileDownloadError) ||
          error.statusCode !== 429 ||
          attempt >= MAX_DOWNLOAD_RATE_LIMIT_RETRIES
        ) {
          throw error;
        }
        const delayMs = this.retryDelayMs(attempt, error.retryAfterMs);
        if (delayMs === null) {
          throw error;
        }
        // Fail fast with expired-link if the signed URL will expire before the retry runs.
        parseDeepseekExportUrl(url, Date.now() + delayMs);
        progress({ phase: 'downloading', completed: 0, total: null });
        await sleepAbortable(delayMs, signal);
        parseDeepseekExportUrl(url);
      }
    }
  }

  /** An unreadable conversation is skipped rather than failing the whole import. */
  private async readConversation(uri: string | undefined): Promise<ConversationReadResult> {
    if (uri === undefined) return { ok: false, reason: 'missing-file' };
    try {
      const parsed = deepseekConversationSchema.safeParse(
        await loadDeepseekArchive().readDeepseekJson(new File(uri)),
      );
      if (parsed.success) return { ok: true, data: parsed.data };
      return { ok: false, reason: 'schema-invalid' };
    } catch (error) {
      if (!(error instanceof DeepseekImportError)) throw error;
      if (
        error.reasonCode === 'missing-file' ||
        error.reasonCode === 'too-large' ||
        error.reasonCode === 'read-failed' ||
        error.reasonCode === 'invalid-json'
      ) {
        return { ok: false, reason: error.reasonCode };
      }
      return { ok: false, reason: error.code === 'too-large' ? 'too-large' : 'invalid-json' };
    }
  }
}

/** Called at each unit of work: checks cancellation and yields to the app once 50 ms have passed. */
function createTimeSlice(signal: AbortSignal) {
  let started = Date.now();
  return async () => {
    signal.throwIfAborted();
    if (Date.now() - started < 50) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    signal.throwIfAborted();
    started = Date.now();
  };
}

/** Archive names are display text; make them safe file names instead of rejecting them. */
function attachmentName(name: string, exportPath: string): string {
  const candidate = (name || exportPath.split('/').at(-1) || '')
    .replace(/[\\/\0]/g, '_')
    .trim()
    .slice(0, 255);
  const parsed = SafeNameSchema.safeParse(candidate);
  return parsed.success ? parsed.data : 'image';
}
