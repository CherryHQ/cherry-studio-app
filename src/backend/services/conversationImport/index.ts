import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database, DbService } from '@/backend/data/db/DbService';
import {
  agentSessionMessageTable,
  agentSessionTable,
  createOrderedUuid,
} from '@/backend/data/db/schemas';
import type { PreferenceService } from '@/backend/data/preference';
import type { AgentService } from '@/backend/data/services/agent';
import { FileEntryService } from '@/backend/data/services/fileEntry';
import { writeAgentSessionMessagePartsByIdTx } from '@/backend/data/services/utils/agentSessionMessageParts';
import { createAgentData } from '@/backend/services/agents/agentData';
import { FileDownloadError } from '@/backend/services/download';
import { importManagedFile } from '@/backend/services/file/importFile';
import { discardInternalEntries } from '@/backend/services/file/storage';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import type { CloudState } from '@/shared/contracts/cloud';
import {
  CONVERSATION_SOURCES,
  ConversationImportError,
  type ConversationImportOptions,
  type ConversationImportSession,
  type ConversationImportModule,
  type ConversationImportResult,
  type ConversationSource,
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
    this.run(
      options,
      async (ctx) => {
        const url = parseDeepseekExportUrl(input);
        const root = createRoot();
        try {
          const file = new File(root, 'export.zip');
          ctx.onProgress({ phase: 'downloading', completed: 0, total: null });
          await downloadArchive(url, file.uri, ctx.signal, ctx.onProgress, this.retryDelayMs);
          const plan = await prepareImport([file], root, ctx, true);
          return await this.publish(plan, ctx);
        } finally {
          removeRoot(root);
        }
      },
      { source: 'deepseek' },
    );

  prepareFiles: ConversationImportModule['prepareFiles'] = (files, options) =>
    this.run(options, async (ctx, startedAt) => {
      if (!files.length) throw new ConversationImportError('empty');
      const root = createRoot();
      try {
        const plan = await prepareImport(files, root, ctx);
        ctx.signal.throwIfAborted();
        const preparationMs = performance.now() - startedAt;
        const session: ConversationImportSession = {
          preview: Object.freeze({ ...plan.preview }),
          commit: async (next) => {
            if (this.preview !== session)
              throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
            this.preview = undefined;
            return this.run(next, (write) => this.publish(plan, write, true), {
              source: plan.preview.source,
              preparationMs,
              cleanup: () => removeRoot(root),
            });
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
    work: (ctx: ImportContext, startedAt: number) => Promise<T>,
    publication?: { source: ConversationSource; preparationMs?: number; cleanup?: () => void },
  ): Promise<T> {
    if (this.hasPendingStorageWork() || this.stopped || storageMutationGate.isFrozen) {
      publication?.cleanup?.();
      throw new ConversationImportError('busy');
    }
    const startedAt = performance.now();
    this.controller = new AbortController();
    const linked = linkAbortSignals([this.controller.signal, options.signal]);
    const ctx: ImportContext = {
      source: publication?.source,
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
        return work(ctx, startedAt);
      })
      .finally(() => publication?.cleanup?.());
    this.pending = pending;
    let outcome: 'completed' | 'failed' | 'cancelled' = 'completed';
    let failureCode: ConversationImportError['code'] | undefined;
    let failureReasonCode: ConversationImportError['reasonCode'] | undefined;
    try {
      return await pending;
    } catch (cause) {
      outcome = ctx.signal.aborted ? 'cancelled' : 'failed';
      if (ctx.signal.aborted) throw ctx.signal.reason;
      const normalized =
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
      failureCode = normalized.code;
      failureReasonCode = normalized.reasonCode;
      throw normalized;
    } finally {
      // A preview can sit open indefinitely. Only count time spent preparing and publishing.
      if (publication || outcome !== 'completed') {
        const summary = {
          operation: ctx.source ?? 'file',
          outcome,
          durationMs: Math.round((publication?.preparationMs ?? 0) + performance.now() - startedAt),
          ...(failureCode ? { code: failureCode } : {}),
          ...(failureReasonCode ? { reasonCode: failureReasonCode } : {}),
        };
        if (outcome === 'failed') logger.warn('Conversation import', summary);
        else logger.info('Conversation import', summary);
      }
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
      signal.throwIfAborted();
      storageMutationGate.assertWritable();
      ctx.onProgress({ phase: 'importing', completed: 0, total: items.length });
      await this.prepareImages(plan, ctx, images);
      const now = Date.now();
      const slice = timeSlice(signal);
      // One transaction publishes the selected batch. Never leave a partially written Agent.
      const writeConversations = async (tx: Database) => {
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
      };
      const result = await this.dbService.withWriteTx(writeConversations, { truncateWal: true });
      committed = true;
      publishDataApiChanges(['/agents', `/agents/${result.agentId}`, '/agent-sessions']);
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
    // Cache cleanup can reclaim an abandoned staging directory later.
  }
}
