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
import { FileDownloadError } from '@/backend/services/download';
import { discardInternalEntries } from '@/backend/services/file/fileStorage';
import { importManagedFile } from '@/backend/services/file/importManagedFile';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import type { CloudState } from '@/shared/contracts/cloud';
import {
  CONVERSATION_SOURCES,
  ConversationImportError,
  type ConversationImportOptions,
  type ConversationImportSession,
  type ConversationImportModule,
  type ConversationImportResult,
} from '@/shared/contracts/conversationImport';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { DEEPSEEK_AGENT_AVATAR } from '@/shared/data/types/agent';
import { type FileEntry, SafeNameSchema } from '@/shared/data/types/file';
import { parseDeepseekExportUrl } from '@/shared/utils/deepseekExportUrl';

import { convertConversation } from './conversation';
import { defaultDownloadRetryDelayMs, downloadArchive } from './deepseekDownload';
import { readDeepseekImageMediaType } from './importArchive';
import {
  type ImportContext,
  type PreparedImport,
  imageUri,
  prepareImport,
  readCandidate,
  readError,
  recordSkip,
  timeSlice,
} from './prepareImport';

const logger = loggerService.withContext('ConversationImport');

/** Composition owns cancellation and joins accepted work before its database is closed. */
export class ConversationImportRuntime implements ConversationImportModule {
  private readonly files: FileEntryService;
  private readonly agents: AgentService;
  private pending: Promise<unknown> | undefined;
  private preview: ConversationImportSession | undefined;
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

  hasPendingStorageWork = () => !!this.pending || !!this.preview;

  importFromUrl: ConversationImportModule['importFromUrl'] = (input, options) =>
    this.run(options, async (ctx) => {
      const url = parseDeepseekExportUrl(input);
      ctx.source = 'deepseek';
      ctx.phase = 'download';
      const root = createRoot();
      try {
        const file = new File(root, 'export.zip');
        ctx.onProgress({ phase: 'downloading', completed: 0, total: null });
        await downloadArchive(url, file.uri, ctx.signal, ctx.onProgress, this.retryDelayMs);
        const plan = await prepareImport([file.uri], root, ctx, true);
        return await this.publish(plan, ctx);
      } finally {
        removeRoot(root);
      }
    });

  prepareFiles: ConversationImportModule['prepareFiles'] = (uris, options) =>
    this.run(options, async (ctx) => {
      if (!uris.length) throw new ConversationImportError('empty');
      const root = createRoot();
      try {
        const plan = await prepareImport(uris, root, ctx);
        ctx.signal.throwIfAborted();
        const session: ConversationImportSession = {
          preview: Object.freeze({ ...plan.preview }),
          commit: async (next) => {
            if (this.preview !== session)
              throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
            this.preview = undefined;
            return this.run(
              next,
              (write) => {
                write.source = plan.preview.source;
                write.candidateConversations = ctx.candidateConversations;
                write.extractedConversations = ctx.extractedConversations;
                write.skippedConversations = plan.preview.skippedConversations;
                return this.publish(plan, write, true);
              },
              () => removeRoot(root),
            );
          },
          dispose: async () => {
            if (this.preview !== session) return;
            this.preview = undefined;
            removeRoot(root);
          },
        };
        this.preview = session;
        return session;
      } catch (error) {
        removeRoot(root);
        throw error;
      }
    });

  dispose = async () => {
    this.stopped = true;
    this.controller?.abort();
    await this.pending?.catch(() => {});
    await this.preview?.dispose();
  };

  private async run<T>(
    options: ConversationImportOptions,
    work: (ctx: ImportContext) => Promise<T>,
    cleanup?: () => void,
  ): Promise<T> {
    if (this.hasPendingStorageWork() || this.stopped || storageMutationGate.isFrozen) {
      cleanup?.();
      throw new ConversationImportError('busy');
    }
    this.controller = new AbortController();
    const linked = linkAbortSignals([this.controller.signal, options.signal]);
    const ctx: ImportContext = {
      phase: 'link',
      candidateConversations: 0,
      extractedConversations: 0,
      skippedConversations: 0,
      reasons: new Map(),
      signal: linked.signal,
      onProgress(value) {
        try {
          options.onProgress(value);
        } catch {
          /* A view cannot change the import outcome. */
        }
      },
    };
    const pending = Promise.resolve()
      .then(() => {
        ctx.signal.throwIfAborted();
        return work(ctx);
      })
      .finally(() => cleanup?.());
    this.pending = pending;
    try {
      return await pending;
    } catch (cause) {
      if (ctx.signal.aborted) throw ctx.signal.reason;
      const error =
        cause instanceof ConversationImportError
          ? cause
          : cause instanceof FileDownloadError
            ? cause.reason === 'oversized'
              ? new ConversationImportError('too-large', { cause })
              : cause.reason === 'disk-space'
                ? new ConversationImportError('disk-space', { cause })
                : new ConversationImportError('download', {
                    cause,
                    reasonCode: cause.statusCode === 429 ? 'rate-limited' : undefined,
                  })
            : new ConversationImportError('failed', { cause });
      logger.warn('Conversation import failed', {
        phase: ctx.phase,
        operation: ctx.source,
        code: error.code,
        reasonCode: error.reasonCode,
        statusCode: cause instanceof FileDownloadError ? cause.statusCode : undefined,
        skippedConversations: ctx.skippedConversations || undefined,
        candidateConversations: ctx.candidateConversations || undefined,
        extractedConversations: ctx.extractedConversations || undefined,
      });
      throw error;
    } finally {
      linked.dispose();
      this.pending = undefined;
      this.controller = undefined;
    }
  }

  private async prepareImages(
    plan: PreparedImport,
    ctx: ImportContext,
    images: Map<string, FileEntry>,
  ) {
    const slice = timeSlice(ctx.signal);
    for (const item of plan.items) {
      if (!item.hasImages) continue;
      await slice();
      const { conversation } = await readCandidate(item.candidate, slice);
      for (const message of conversation.messages) {
        for (const part of message.parts) {
          if (part.type !== 'attachment' || !part.imagePath) continue;
          const uri = imageUri(item.candidate, part.imagePath);
          if (!uri || images.has(uri)) continue;
          await slice();
          storageMutationGate.assertWritable();
          const safe = SafeNameSchema.safeParse(
            part.name
              .replace(/[\\/\0]/g, '_')
              .trim()
              .slice(0, 255),
          );
          try {
            const entry = await importManagedFile(
              this.files,
              {
                uri,
                name: safe.success ? safe.data : 'image',
                mediaType: readDeepseekImageMediaType(new File(uri), part.imagePath),
              },
              ctx.signal,
            );
            images.set(uri, entry);
          } catch {
            ctx.signal.throwIfAborted();
            // Missing originals keep their display name instead of a dangling file handle.
          }
        }
      }
    }
  }

  private async publish(
    plan: PreparedImport,
    ctx: ImportContext,
    confirmed = false,
  ): Promise<ConversationImportResult> {
    const { preview, items } = plan;
    const { signal } = ctx;
    const images = new Map<string, FileEntry>();
    const usedFileIds = new Set<string>();
    let committed = false;
    try {
      ctx.phase = 'write';
      signal.throwIfAborted();
      storageMutationGate.assertWritable();
      ctx.onProgress({ phase: 'importing', completed: 0, total: items.length });
      await this.prepareImages(plan, ctx, images);
      const now = Date.now();
      const slice = timeSlice(signal);
      // One transaction publishes the selected batch. Never leave a partially written Agent.
      const result = await this.dbService.withWriteTx(async (tx) => {
        signal.throwIfAborted();
        storageMutationGate.assertWritable();
        const agent = await this.agents.createTx(tx, {
          name: CONVERSATION_SOURCES[preview.source],
          avatar:
            preview.source === 'deepseek'
              ? DEEPSEEK_AGENT_AVATAR
              : preview.source === 'chatgpt'
                ? '💬'
                : '✳️',
        });
        let sessions = 0;
        let messages = 0;
        let missingAttachments = 0;
        let omittedParts = 0;
        let lastPercent = 0;
        ctx.reasons.clear();
        for (const [index, item] of items.entries()) {
          await slice();
          let data;
          try {
            data = await readCandidate(item.candidate, slice);
          } catch (error) {
            if (confirmed || !(error instanceof ConversationImportError)) throw error;
            recordSkip(ctx, error);
            continue;
          }
          if (data.source !== preview.source || data.conversation.messages.length !== item.messages)
            throw new ConversationImportError('invalid', { reasonCode: 'schema-invalid' });
          const converted = convertConversation(data.conversation, {
            agentId: agent.id,
            now,
            createId: createOrderedUuid,
            image: (path) => images.get(imageUri(item.candidate, path) ?? ''),
          });
          signal.throwIfAborted();
          await tx.insert(agentSessionTable).values(converted.session);
          for (const batch of converted.batches) {
            await slice();
            await tx
              .insert(agentSessionMessageTable)
              .values(batch.messages.map(({ parts: _parts, ...message }) => message));
            for (const { id, sessionId, createdAt, parts } of batch.messages) {
              await slice();
              await writeAgentSessionMessagePartsByIdTx(tx, {
                sessionId,
                messageId: id,
                parts,
                timestampMs: createdAt,
                updateSearchableText: false,
              });
              if (images.size)
                for (const part of parts)
                  if (part.type === 'file') usedFileIds.add(part.fileEntryId);
            }
            missingAttachments += batch.missingAttachments;
            messages += batch.messages.length;
          }
          omittedParts += data.conversation.omittedParts;
          sessions++;
          const percent = Math.floor(((index + 1) * 100) / items.length);
          if (percent !== lastPercent) {
            ctx.onProgress({ phase: 'importing', completed: index + 1, total: items.length });
            lastPercent = percent;
          }
        }
        signal.throwIfAborted();
        if (!messages) throw readError(ctx, !ctx.reasons.size);
        return {
          ...preview,
          agentId: agent.id,
          sessions,
          messages,
          missingAttachments,
          omittedParts,
          skippedConversations: preview.skippedConversations + items.length - sessions,
        };
      });
      committed = true;
      publishDataApiChanges(['/agents', `/agents/${result.agentId}`, '/agent-sessions']);
      if (
        result.skippedConversations ||
        result.missingAttachments ||
        result.unreadableFiles ||
        result.omittedParts ||
        result.conflictingConversations
      )
        logger.warn('Conversation import completed with skips', {
          operation: preview.source,
          importedConversations: result.sessions,
          skippedConversations: result.skippedConversations,
          missingAttachments: result.missingAttachments,
          unreadableFiles: result.unreadableFiles,
          omittedParts: result.omittedParts,
          conflictingConversations: result.conflictingConversations,
        });
      return result;
    } finally {
      const unused = [...images.values()].filter(
        (entry) => !committed || !usedFileIds.has(entry.id),
      );
      if (unused.length) await discardInternalEntries(this.files, unused);
    }
  }
}

function createRoot() {
  const root = new Directory(Paths.cache, `conversation-import-${randomUUID()}`);
  root.create({ intermediates: true });
  return root;
}

function removeRoot(root: Directory) {
  try {
    if (root.exists) root.delete();
  } catch {
    logger.warn('Failed to remove import staging');
  }
}
