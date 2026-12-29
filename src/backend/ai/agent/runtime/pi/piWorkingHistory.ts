import type { Api, Message, Model } from '@earendil-works/pi-ai';
import {
  AssistantEntry,
  CompactionEntry,
  type ContextView,
  ResetEntry,
  type EntryDraft,
  type EntryRecord,
  SystemEntry,
  ToolResultEntry,
  UserEntry,
} from '@earendil-works/pi-durable';
import { fitImages } from '@earendil-works/pi-durable/images/fit';
import { z } from 'zod';

import { loggerService } from '@/shared/core/logger/LoggerService';

import type { RuntimeImageLimits, RuntimeImageProcessor } from '../durableTypes';
import type { RuntimeContextCheckpoint, RuntimeJsonValue } from '../types';
import {
  EMPTY_PI_USAGE,
  estimatePiContextUsage,
  type PiConversationInput,
  stripRebuiltNestedCodemodeCalls,
  toPiConversation,
} from './modelMessages';
import { parseCheckpointPayload } from './piLegacyCheckpoint';

const DEFAULT_IMAGE_LIMITS: RuntimeImageLimits = {
  maxWidth: 2000,
  maxHeight: 2000,
  maxBytes: 4.5 * 1024 * 1024,
};

function modelImageLimits(model: Pick<Model<Api>, 'inputLimits'> | undefined): RuntimeImageLimits {
  const resize = model?.inputLimits?.images?.resize;
  return {
    maxWidth: resize?.maxWidth ?? DEFAULT_IMAGE_LIMITS.maxWidth,
    maxHeight: resize?.maxHeight ?? DEFAULT_IMAGE_LIMITS.maxHeight,
    maxBytes: resize?.maxBytes ?? DEFAULT_IMAGE_LIMITS.maxBytes,
  };
}

/**
 * Apply Pi's live `fit-images` preprocessing to imported historical tool-result images when
 * rebuilding a working copy, keeping `createWorkingPiEntries` synchronous for size estimates.
 */
export async function fitWorkingPiEntries(
  entries: EntryDraft[],
  model: Pick<Model<Api>, 'inputLimits'> | undefined,
  processor: RuntimeImageProcessor | undefined,
  signal?: AbortSignal,
): Promise<EntryDraft[]> {
  if (!processor) return entries;
  const limits = modelImageLimits(model);
  const fittedEntries: EntryDraft[] = [];
  for (const entry of entries) {
    signal?.throwIfAborted();
    if (entry.kind !== ToolResultEntry.kind) {
      fittedEntries.push(entry);
      continue;
    }
    const message = entry.model?.[0];
    if (
      message?.role !== 'toolResult' ||
      !Array.isArray(message.content) ||
      !message.content.some((item) => item.type === 'image')
    ) {
      fittedEntries.push(entry);
      continue;
    }
    const fitted = await fitImages(message.content, limits, processor);
    signal?.throwIfAborted();
    if (fitted.kind === 'unchanged') {
      fittedEntries.push(entry);
      continue;
    }
    const existingData =
      entry.data && typeof entry.data === 'object' && !Array.isArray(entry.data)
        ? (entry.data as Record<string, unknown>)
        : undefined;
    const note =
      fitted.notes.length > 0
        ? { severity: 'info' as const, code: 'image', message: fitted.notes.join(' ') }
        : undefined;
    const content = note
      ? [
          ...fitted.content,
          { type: 'text' as const, text: `<harness>\n[info] ${note.message}\n</harness>` },
        ]
      : fitted.content;
    const data = note
      ? {
          ...existingData,
          diagnostics: [
            ...(Array.isArray(existingData?.diagnostics) ? existingData.diagnostics : []),
            note,
          ],
        }
      : entry.data;
    fittedEntries.push({
      ...entry,
      model: [{ ...message, content }],
      ...(data !== undefined ? { data } : {}),
    } as EntryDraft);
  }
  return fittedEntries;
}

/**
 * Rebuild a disposable working copy from Cherry. Importing entries never calls a model or runs a
 * historical tool. A checkpoint contains the bounded active context at a Cherry turn boundary.
 */
export function createWorkingPiEntries(
  request: PiConversationInput & { contextCheckpoint: RuntimeContextCheckpoint | null },
  model: Pick<Model<Api>, 'api' | 'id' | 'provider' | 'input'>,
  options?: { rawMedia?: boolean },
): EntryDraft[] {
  const conversation = toPiConversation(request, model, options);
  const checkpoint = request.contextCheckpoint;
  const working = readPiContextCheckpoint(checkpoint?.payload);
  if (working)
    return [
      { kind: ResetEntry.kind, head: 'self' },
      ...stripStaleCheckpointUsage(stripRebuiltNestedCodemodeCalls(working)).map(historyEntry),
      ...conversation.historyTurns.flatMap((turn) => turn.messages.map(historyEntry)),
    ];
  const payload = parseCheckpointPayload(checkpoint?.payload);
  if (checkpoint && !payload)
    throw new Error('A trimmed history needs a valid saved context checkpoint.');

  let turns = conversation.historyTurns;
  if (payload?.resume) {
    const resume = payload.resume;
    const index = turns.findIndex((turn) => turn.turnId === resume.turnId);
    if (index < 0)
      throw new Error('The legacy summary split point is missing from the retained history.');
    turns = turns.slice(index);
    const first = turns[0]!;
    // An offset measured against a native replay cannot address the normalized projection. Retain
    // that whole turn; repeating a summarized prefix is preferable to silently losing its tail.
    const offset =
      resume.replayKind === undefined && resume.messageOffset <= first.messages.length
        ? resume.messageOffset
        : 0;
    turns = [{ ...first, messages: first.messages.slice(offset) }, ...turns.slice(1)];
  }

  const rebuiltMessages = payload
    ? turns.flatMap((turn) => turn.messages)
    : discardUnderestimatedRebuiltUsage(turns.flatMap((turn) => turn.messages));

  return [
    ...(payload
      ? [
          {
            kind: CompactionEntry.kind,
            head: 'self' as const,
            data: { reason: 'manual' as const },
            model: [
              {
                role: 'user' as const,
                content: `The earlier conversation was summarized before migration. Continue from this summary and the following original messages.\n\n<conversation-summary>\n${payload.summary}\n</conversation-summary>`,
                timestamp: 0,
              },
            ],
          },
        ]
      : []),
    ...rebuiltMessages.map(historyEntry),
  ];
}

/**
 * Drop a stored provider `contextTokens` anchor during a full-history rebuild when the rebuilt
 * prefix before that answer already estimates higher than the stored measurement (which happens
 * when the measurement came from a compacted working context whose checkpoint was not reused).
 */
function discardUnderestimatedRebuiltUsage(messages: readonly Message[]): Message[] {
  let anchoredIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role === 'assistant' && message.usage.totalTokens > 0) {
      anchoredIndex = index;
      break;
    }
  }
  if (anchoredIndex < 0) return messages as Message[];
  const anchored = messages[anchoredIndex] as Extract<Message, { role: 'assistant' }>;
  const prefixWithoutUsage = messages
    .slice(0, anchoredIndex)
    .map((message) =>
      message.role === 'assistant' ? { ...message, usage: EMPTY_PI_USAGE } : message,
    );
  const estimatedPrefixTokens = estimatePiContextUsage(prefixWithoutUsage).tokens;
  if (anchored.usage.totalTokens >= estimatedPrefixTokens) return messages as Message[];
  return messages.map((message, index) =>
    index === anchoredIndex ? { ...message, usage: EMPTY_PI_USAGE } : message,
  );
}

/**
 * Invalidate pre-compaction assistant usage measurements carried inside a restored checkpoint
 * whose leading summary message has a newer timestamp than retained messages before compaction.
 */
function stripStaleCheckpointUsage(messages: readonly Message[]): Message[] {
  const headTimestamp = messages[0]?.timestamp;
  if (typeof headTimestamp !== 'number' || headTimestamp <= 0) return messages as Message[];
  let changed = false;
  const result = messages.map((message, index) => {
    if (
      index > 0 &&
      message.role === 'assistant' &&
      message.usage.totalTokens > 0 &&
      message.timestamp < headTimestamp
    ) {
      changed = true;
      return { ...message, usage: EMPTY_PI_USAGE };
    }
    return message;
  });
  return changed ? result : (messages as Message[]);
}

/**
 * Export a Pi ContextView as a durable context checkpoint, zeroing pre-compaction assistant usage
 * measurements (`entry.id < head.id`) so restoring after ResetEntry never re-applies pre-compaction
 * token counts and triggers redundant re-compaction.
 */
export async function createPiContextCheckpointFromView(
  anchorTurnId: string,
  view: Pick<ContextView, 'head' | 'entries' | 'contributions' | 'messages'>,
  options: {
    promptMode?: 'managed' | 'raw';
    retainedUserMessageId(entry: EntryRecord): Promise<string | undefined>;
  },
): Promise<RuntimeContextCheckpoint | null> {
  if (!view.head || (!CompactionEntry.is(view.head) && !ResetEntry.is(view.head))) return null;
  let messages: readonly Message[] = view.messages;
  let boundary: ReplayBoundary | undefined;
  if (CompactionEntry.is(view.head)) {
    const headId = view.head.id;
    // Only Pi's head marks a real summary. A reset or user-authored summary lookalike
    // cannot establish where to resume in Cherry's transcript.
    const summary = view.contributions[0]?.[0];
    const index = view.entries.findIndex(
      (entry, i) => i > 0 && UserEntry.is(entry) && view.contributions[i]?.[0]?.role === 'user',
    );
    const retained = index > 0 ? view.contributions[index]?.[0] : undefined;
    const visible = messages.filter((message) => message.role !== 'system');
    if (summary?.role === 'user' && summary === visible[0] && retained?.role === 'user') {
      const prefixLength = visible.indexOf(retained);
      if (prefixLength > 0) {
        const userMessageId = await options.retainedUserMessageId(view.entries[index]!);
        if (userMessageId) boundary = { userMessageId, prefixLength };
      }
    }
    const preCompaction = new Set<Message>();
    for (let index = 0; index < view.entries.length; index += 1) {
      if (view.entries[index]!.id >= headId) continue;
      for (const message of view.contributions[index] ?? []) {
        if (message.role === 'assistant') preCompaction.add(message);
      }
    }
    if (preCompaction.size > 0) {
      messages = view.messages.map((message) =>
        message.role === 'assistant' && preCompaction.has(message)
          ? { ...message, usage: EMPTY_PI_USAGE }
          : message,
      );
    }
  }
  return createPiContextCheckpoint(anchorTurnId, messages, {
    promptMode: options.promptMode,
    boundary,
  });
}

function historyEntry(message: Message): EntryDraft {
  switch (message.role) {
    case 'user':
      return { kind: UserEntry.kind, model: [message] };
    case 'assistant':
      return { kind: AssistantEntry.kind, model: [message] };
    case 'toolResult':
      return { kind: ToolResultEntry.kind, model: [message], data: { diagnostics: [] } };
    case 'system':
      return { kind: SystemEntry.kind, model: [message] };
  }
}

const logger = loggerService.withContext('piWorkingHistory');
const CHECKPOINT_KIND = 'pi-durable-context-v1';
type ReplayBoundary = { userMessageId: string; prefixLength: number };
export const MAX_PI_CONTEXT_CHECKPOINT_BYTES = 1024 * 1024;
const OMITTED_CHECKPOINT_IMAGE_NOTE = '[Image attachment omitted from saved context checkpoint.]';

function serializeCheckpointMessages(messages: readonly Message[]) {
  const serialized = JSON.stringify({ kind: CHECKPOINT_KIND, messages });
  return {
    serialized,
    byteLength: new TextEncoder().encode(serialized).byteLength,
  };
}

function stripNonWebDiagnostics(messages: readonly Message[]): Message[] {
  let changed = false;
  const result = messages.map((message) => {
    if (message.role !== 'assistant' || !message.diagnostics?.length) return message;
    const retained = message.diagnostics.filter((entry) => entry.type === 'cherry.web');
    if (retained.length === message.diagnostics.length) return message;
    changed = true;
    if (retained.length === 0) {
      const { diagnostics: _diagnostics, ...rest } = message;
      return rest;
    }
    return { ...message, diagnostics: retained };
  });
  return changed ? result : (messages as Message[]);
}

function stripInlineImages(messages: readonly Message[]): Message[] {
  let changed = false;
  const result = messages.map((message) => {
    if (
      (message.role !== 'user' && message.role !== 'toolResult') ||
      !Array.isArray(message.content) ||
      !message.content.some((part) => part.type === 'image')
    ) {
      return message;
    }
    changed = true;
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === 'image'
          ? { type: 'text' as const, text: OMITTED_CHECKPOINT_IMAGE_NOTE }
          : part,
      ),
    } as Message;
  });
  return changed ? result : (messages as Message[]);
}

/**
 * Keep the complete edited context when possible. For a bounded prefix, the anchor
 * still identifies the owner for invalidation; the first retained input starts replay.
 */
export function createPiContextCheckpoint(
  anchorTurnId: string,
  messages: readonly Message[],
  options?: { promptMode?: 'managed' | 'raw'; boundary?: ReplayBoundary },
): RuntimeContextCheckpoint | null {
  const boundary = options?.boundary;
  // A cut inside a turn needs its entire retained assistant/tool suffix. Only a
  // whole-turn cut can also yield a standalone summary for another prompt mode.
  const header = {
    version: 1 as const,
    anchorTurnId,
    promptMode: options?.promptMode ?? 'managed',
    ...(boundary?.prefixLength === 1
      ? { summaryBoundaryUserMessageId: boundary.userMessageId }
      : {}),
  };
  let candidate: Message[] = messages.filter((message) => message.role !== 'system');
  let encoded = serializeCheckpointMessages(candidate);
  if (encoded.byteLength > MAX_PI_CONTEXT_CHECKPOINT_BYTES) {
    candidate = stripNonWebDiagnostics(candidate);
    encoded = serializeCheckpointMessages(candidate);
  }
  if (encoded.byteLength > MAX_PI_CONTEXT_CHECKPOINT_BYTES && boundary) {
    const prefix = serializeCheckpointMessages(candidate.slice(0, boundary.prefixLength));
    if (prefix.byteLength <= MAX_PI_CONTEXT_CHECKPOINT_BYTES) {
      return {
        ...header,
        replayFromUserMessageId: boundary.userMessageId,
        payload: JSON.parse(prefix.serialized) as RuntimeJsonValue,
      };
    }
  }
  if (encoded.byteLength > MAX_PI_CONTEXT_CHECKPOINT_BYTES) {
    candidate = stripInlineImages(candidate);
    encoded = serializeCheckpointMessages(candidate);
  }
  // Never truncate a signed block, individual message, or unsummarized turn; skip safely so the
  // anchorTurnId contract stays exact and any earlier valid checkpoint remains intact.
  if (encoded.byteLength > MAX_PI_CONTEXT_CHECKPOINT_BYTES) {
    logger.warn('Agent context checkpoint skipped', {
      operation: 'ai.checkpoint',
      reasonCode: 'checkpoint_too_large',
      byteLength: encoded.byteLength,
      messageCount: candidate.length,
    });
    return null;
  }
  return { ...header, payload: JSON.parse(encoded.serialized) as RuntimeJsonValue };
}

const SummaryMessage = z.object({
  role: z.literal('user'),
  content: z.tuple([z.object({ type: z.literal('text'), text: z.string().regex(/\S/u) })]),
  timestamp: z.number().finite(),
});

/** Reconstruct just the summary data. Never carry media, usage or tool state across modes. */
export function projectPiContextSummary(
  checkpoint: RuntimeContextCheckpoint,
  promptMode: 'managed' | 'raw',
): RuntimeContextCheckpoint | null {
  const { payload, summaryBoundaryUserMessageId: from } = checkpoint;
  if (
    !from ||
    !checkpoint.promptMode ||
    checkpoint.promptMode === promptMode ||
    (checkpoint.replayFromUserMessageId && from !== checkpoint.replayFromUserMessageId) ||
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    payload.kind !== CHECKPOINT_KIND ||
    (payload.promptMode !== undefined && payload.promptMode !== checkpoint.promptMode) ||
    !Array.isArray(payload.messages)
  )
    return null;
  const summary = SummaryMessage.safeParse(payload.messages[0]);
  if (!summary.success) return null;
  return {
    version: 1,
    anchorTurnId: checkpoint.anchorTurnId,
    promptMode,
    replayFromUserMessageId: from,
    payload: { kind: CHECKPOINT_KIND, messages: [summary.data] },
  };
}

/** Checkpoints capture mode-specific user media envelopes and cannot cross managed/raw modes. */
export function isPiContextCheckpointCompatible(
  checkpoint: RuntimeContextCheckpoint,
  promptMode: 'managed' | 'raw',
): boolean {
  const payload = checkpoint.payload;
  if (
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    'kind' in payload &&
    payload.kind === CHECKPOINT_KIND
  ) {
    // Older Pi snapshots only tagged raw payloads. Never override a conflicting mode.
    if (
      (checkpoint.promptMode ?? payload.promptMode ?? 'managed') !== promptMode ||
      (payload.promptMode !== undefined && payload.promptMode !== promptMode)
    )
      return false;
    try {
      return readPiContextCheckpoint(payload) !== null;
    } catch {
      return false;
    }
  }
  // Legacy summary checkpoints were only created in managed modes.
  return (
    promptMode === 'managed' && !checkpoint.promptMode && parseCheckpointPayload(payload) !== null
  );
}

function readPiContextCheckpoint(payload: unknown): Message[] | null {
  if (
    !payload ||
    typeof payload !== 'object' ||
    !('kind' in payload) ||
    payload.kind !== CHECKPOINT_KIND
  )
    return null;
  if (!('messages' in payload) || !Array.isArray(payload.messages))
    throw new Error('The saved Pi context has no messages.');
  for (const message of payload.messages)
    if (
      !message ||
      typeof message !== 'object' ||
      !['user', 'assistant', 'toolResult'].includes(message.role) ||
      !(typeof message.content === 'string' || Array.isArray(message.content))
    )
      throw new Error('The saved Pi context contains an invalid message.');
  return payload.messages as Message[];
}
