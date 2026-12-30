import { BACKGROUND_CONTEXT, withAbortSignal, type Context } from '@earendil-works/chord/context';
import type { Draft } from '@earendil-works/chord/delta';
import type { JsonValue } from '@earendil-works/chord/json';
import {
  calculateContextTokens,
  estimateMessageTokens,
} from '@earendil-works/pi-ai/utils/estimate';
import {
  CompactionEntry,
  CompactionTask,
  configure,
  defineDoc,
  defineDocFamily,
  Harness,
  type AgentChange,
  type CompactionResult,
  type Conversation,
  type ConversationAbortResult,
  type ConversationDocToken,
  type ConversationId,
  type ContextEdit,
  type EntryDraft,
  type EntryId,
  type HarnessOptions,
  type JsonObject,
  type Cursor,
  type EntryRecord,
  type InputSubmissionDraft,
  type InboxState,
  type HookApi,
  LiveDoc,
  InboxDoc,
  type SubmissionRecord,
  type SubmissionId,
  ProviderDoc,
  type Storage,
  type TaskGraph,
  type TaskId,
  type Tx,
} from '@earendil-works/pi-durable';

import { loggerService } from '@/shared/core/logger/LoggerService';

import type {
  RuntimeInputParent,
  RuntimePromptSection,
  RuntimeQueueSelection,
} from '../durableTypes';
import { RuntimeOptionsSchema } from '../runtimeSchemas';
import type { RuntimeOptions } from '../types';
import { estimatePiContextUsage } from './modelMessages';
import { PiCompactionError, readPiCompactionFailure } from './piCompaction';
import { PiPendingApprovalsDoc, PiPendingQuestionsDoc } from './piPendingInteractions';
import { PI_REPLY_EDIT_KIND } from './piReplyEditing';
import { ToolInstructions } from './piToolInstructions';

const logger = loggerService.withContext('PiDurableRuntime');

function estimateEntryTail(entry: EntryRecord, tokens: number, toolResults: Map<string, number>) {
  // Edits and compaction can change messages that precede the measurement.
  if (entry.edits?.length || (entry.head !== undefined && entry.head !== entry.id))
    return undefined;
  const messages = entry.model ?? [];
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.role === 'assistant') {
      if (
        message.stopReason === 'aborted' ||
        message.stopReason === 'error' ||
        message.stopReason === 'deferred'
      )
        continue;
      for (const part of message.content) {
        if (part.type !== 'toolCall') continue;
        const result = toolResults.get(part.id);
        // Pi synthesizes a result when the call is still open.
        if (result === undefined) return undefined;
        tokens += result;
      }
      toolResults.clear();
      const usage = message.api === 'cherry' ? 0 : calculateContextTokens(message.usage);
      if (usage > 0)
        return {
          tokens: tokens + usage,
          measured: true as const,
          timestamp: message.timestamp,
          estimated: tokens > 0,
        };
    } else if (message.role === 'toolResult') {
      // In reverse order, the earliest result before the next assistant wins.
      toolResults.set(message.toolCallId, estimateMessageTokens(message));
      continue;
    } else if (message.role === 'system') {
      // The first system message can move ahead of a measured response.
      return undefined;
    }
    tokens += estimateMessageTokens(message);
  }
  return { tokens, measured: false as const };
}

type PiSessionBinding = {
  conversationId: ConversationId | null;
  revision: number;
};

/** The binding identifies a disposable copy of a Cherry transcript revision. */
const SessionBinding = defineDocFamily<PiSessionBinding, number>({
  kind: 'cherry.session',
  version: 1,
  scope: 'session',
  checkpointWhen: () => true,
  family: true,
  initial: (revision) => ({ conversationId: null, revision }),
});

/**
 * Display identities and original managed-file references, not an assistant transcript mirror.
 * `editBoundary` extends a latest answer through a reply edit appended after it.
 */
const SubmissionMetadata = defineDocFamily<
  {
    value: JsonObject;
    editBoundary?: number;
    metadataOverlay?: JsonObject;
    // Read-only compatibility for in-flight #2517 submissions written before metadataOverlay.
    executedAutoModelPlan?: JsonObject;
  },
  JsonObject
>({
  kind: 'cherry.submission',
  version: 1,
  scope: 'session',
  checkpointWhen: () => true,
  family: true,
  initial: (value) => ({ value }),
});

/** Tiny aliases support selected-ID reads without maintaining a second transcript table. */
const MessageBinding = defineDocFamily<
  { requestId: string; role: 'user' | 'assistant' },
  { requestId: string; role: 'user' | 'assistant' }
>({
  kind: 'cherry.message-binding',
  version: 1,
  scope: 'session',
  checkpointWhen: () => true,
  family: true,
  initial: (identity) => identity,
});

/** No credentials, transport headers or device paths belong in this document. */
const RequestOptions = defineDocFamily<{ value: JsonObject }, JsonObject>({
  kind: 'cherry.request-options',
  version: 1,
  scope: 'session',
  checkpointWhen: () => true,
  family: true,
  initial: (value) => ({ value }),
});

/** Reconstruct registry code before resume; callbacks and credentials are never stored. */
const Configuration = defineDocFamily<{ value: JsonObject }, JsonObject>({
  kind: 'cherry.configuration',
  version: 1,
  scope: 'session',
  checkpointWhen: () => true,
  family: true,
  initial: (value) => ({ value }),
});

const UsageDelivery = defineDocFamily<{ value: JsonObject; delivered: boolean }, JsonObject>({
  kind: 'cherry.usage-delivery',
  version: 1,
  scope: 'session',
  checkpointWhen: () => true,
  family: true,
  initial: (value) => ({ value, delivered: false }),
});

/** Only outstanding IDs: delivery never rescans the complete analytics history. */
const UsagePending = defineDocFamily<{ ids: string[] }, null>({
  kind: 'cherry.usage-pending',
  version: 1,
  scope: 'session',
  checkpointWhen: () => true,
  family: true,
  initial: () => ({ ids: [] }),
});

/** Managed-file authorization is rebuilt from Cherry and extended by admitted inputs/tools. */
export const ResourceScope = defineDoc<{ fileEntryIds: string[] }>({
  kind: 'cherry.resources',
  version: 1,
  scope: 'conversation',
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 32,
  history: 'latest',
  fork: 'current',
  initial: () => ({ fileEntryIds: [] }),
});

type PiHistoryPage = {
  entries: readonly EntryRecord[];
  next?: Cursor;
  submissions: readonly { record: SubmissionRecord; metadata?: JsonObject }[];
};

type SubmissionIndex = {
  entries: Map<EntryId, SubmissionRecord>;
  queued: Map<SubmissionId, SubmissionRecord>;
};

function conversationOwnership(taskId?: TaskId) {
  return taskId === undefined ? { kind: 'ownerless' as const } : { kind: 'task' as const, taskId };
}

type PiConversationSeed = {
  ownerTaskId?: TaskId;
  sessionId: string;
  revision: number;
  agent: AgentChange;
  options?: RuntimeOptions;
  configuration?: JsonObject;
  initialInstructions?: readonly RuntimePromptSection[];
  resourceFileEntryIds?: readonly string[];
  entries?: readonly EntryDraft[];
};

/** One application-owned Harness. All Pi types stay inside this implementation directory. */
export class PiDurableRuntime {
  /** Derived correlation only: no model bodies, and rebuilt from Pi after reopen or eviction. */
  private readonly submissionIndexes = new Map<ConversationId, SubmissionIndex>();
  /** Several manual callers can join the same background compaction. */
  private readonly compactionWaiters = new Map<ConversationId, number>();
  private readonly unsubscribeCommits: () => void;

  private constructor(
    private readonly harness: Harness,
    private readonly storage: Storage,
  ) {
    const observation = harness.observeCommits({
      advance: (publication) => {
        for (const change of publication.changes) {
          if (change.type !== 'submission') continue;
          const record = change.value;
          const index = this.submissionIndexes.get(record.conversationId);
          if (index) indexSubmission(index, record);
        }
      },
      end: () => {},
    });
    this.unsubscribeCommits = () => observation.detach();
  }

  static async open(
    storage: Storage,
    options: HarnessOptions,
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<PiDurableRuntime> {
    return new PiDurableRuntime(await Harness.open(storage, options, context), storage);
  }

  /** Atomic working-copy creation; importing entries creates no tasks or model requests. */
  async ensureConversation(
    seed: PiConversationSeed,
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<Conversation> {
    const id = await this.harness.commit(async (tx) => {
      // Acquire the existing binding before table writes: Pi forbids read-after-write.
      const binding = await tx.doc(SessionBinding, seed.sessionId, seed.revision);
      assertWorkingCopy(binding);
      if (binding.conversationId !== null) {
        if (binding.revision !== seed.revision) throw new Error('The working copy is obsolete.');
        return binding.conversationId;
      }
      if (seed.configuration) await tx.doc(Configuration, seed.sessionId, seed.configuration);
      const conversation = await tx.createConversation({
        ownership: conversationOwnership(seed.ownerTaskId),
      });
      await configure(tx, conversation.id, seed.agent);
      const instructions = await tx.doc(ToolInstructions, conversation.id);
      instructions.sections = [...(seed.initialInstructions ?? [])];
      const provider = await tx.doc(ProviderDoc, conversation.id);
      await tx.doc(RequestOptions, provider.sessionId, jsonOptions(seed.options ?? {}));
      const resources = await tx.doc(ResourceScope, conversation.id);
      resources.fileEntryIds = [...new Set(seed.resourceFileEntryIds ?? [])];
      for (const entry of seed.entries ?? []) await tx.appendEntry(conversation.id, entry);
      binding.conversationId = conversation.id;
      return conversation.id;
    }, context);
    return this.requireConversation(id, context);
  }

  /**
   * Atomic native history fork into a new working copy. The fork sees the source's
   * entries through `at` and starts with its own agent, options and instructions.
   */
  async forkConversation(
    source: string,
    seed: PiConversationSeed & { at: EntryId; resourceFileEntryIds: readonly string[] },
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<Conversation> {
    const parent = await this.requireSession(source, context);
    const id = await this.harness.commit(async (tx) => {
      const sourceBinding = await tx.doc(SessionBinding, source, 0);
      if (sourceBinding.conversationId !== parent.id)
        throw new Error('The source working copy changed before the fork.');
      const binding = await tx.doc(SessionBinding, seed.sessionId, seed.revision);
      assertWorkingCopy(binding);
      if (binding.conversationId !== null) throw new Error('The working copy already exists.');
      if (seed.configuration) await tx.doc(Configuration, seed.sessionId, seed.configuration);
      const conversation = await tx.forkConversation(parent.id, seed.at, {
        ownership: conversationOwnership(seed.ownerTaskId),
      });
      await configure(tx, conversation.id, seed.agent);
      const instructions = await tx.doc(ToolInstructions, conversation.id);
      instructions.sections = [...(seed.initialInstructions ?? [])];
      const provider = await tx.doc(ProviderDoc, conversation.id);
      await tx.doc(RequestOptions, provider.sessionId, jsonOptions(seed.options ?? {}));
      const resources = await tx.doc(ResourceScope, conversation.id);
      // The Host supplies the fork prefix's grants; later source inputs must not survive.
      resources.fileEntryIds = [...new Set(seed.resourceFileEntryIds)];
      binding.conversationId = conversation.id;
      return conversation.id;
    }, context);
    return this.requireConversation(id, context);
  }

  async conversation(
    sessionId: string,
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<Conversation | undefined> {
    const binding = await this.binding(sessionId, context);
    return binding?.conversationId === undefined || binding.conversationId === null
      ? undefined
      : this.requireConversation(binding.conversationId, context);
  }

  async binding(sessionId: string, context: Context = BACKGROUND_CONTEXT) {
    const binding = await this.harness.snapshot(SessionBinding, sessionId, context);
    if (binding) assertWorkingCopy(binding);
    return binding;
  }

  configuration(sessionId: string, context: Context = BACKGROUND_CONTEXT) {
    return this.harness
      .snapshot(Configuration, sessionId, context)
      .then((document) => document?.value);
  }

  /** Migrate recovered configuration without resetting loaded tools or retained instructions. */
  async restoreConfiguration(
    sessionId: string,
    value: JsonObject,
    agent: AgentChange,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    const conversation = await this.requireSession(sessionId, context);
    await conversation.commit(async (tx) => {
      const document = await tx.doc(Configuration, sessionId, value);
      document.value = value;
      await configure(tx, conversation.id, agent);
    }, context);
  }

  async saveUsage(id: string, value: JsonObject) {
    await this.harness.commit(async (tx) => {
      const pending = await tx.doc(UsagePending, 'pending', null);
      const delivery = await tx.doc(UsageDelivery, id, value);
      if (!delivery.delivered && !pending.ids.includes(id)) pending.ids.push(id);
    }, BACKGROUND_CONTEXT);
  }

  async pendingUsage() {
    const reports: { id: string; value: JsonObject }[] = [];
    const pending = await this.harness.snapshot(UsagePending, 'pending', BACKGROUND_CONTEXT);
    for (const id of pending?.ids ?? []) {
      const delivery = await this.harness.snapshot(UsageDelivery, id, BACKGROUND_CONTEXT);
      if (!delivery) throw new Error('A pending usage receipt is missing.');
      if (!delivery.delivered) reports.push({ id, value: delivery.value });
    }
    return reports;
  }

  async acknowledgeUsage(id: string) {
    await this.harness.commit(async (tx) => {
      // The receipt already exists; the seed only satisfies the family signature.
      const delivery = await tx.doc(UsageDelivery, id, {});
      const pending = await tx.doc(UsagePending, 'pending', null);
      delivery.delivered = true;
      pending.ids = pending.ids.filter((value) => value !== id);
    }, BACKGROUND_CONTEXT);
  }

  async providerSessionId(sessionId: string, context: Context = BACKGROUND_CONTEXT) {
    const conversation = await this.requireSession(sessionId, context);
    return (await this.harness.snapshot(ProviderDoc, conversation.id, context))?.sessionId;
  }

  async resourceFileEntryIds(sessionId: string, context: Context = BACKGROUND_CONTEXT) {
    const conversation = await this.requireSession(sessionId, context);
    return (
      (await this.harness.snapshot(ResourceScope, conversation.id, context))?.fileEntryIds ?? []
    );
  }

  async grantFiles(
    sessionId: string,
    ids: readonly string[],
    context: Context = BACKGROUND_CONTEXT,
  ) {
    if (!ids.length) return;
    const conversation = await this.requireSession(sessionId, context);
    await conversation.commit(async (tx) => {
      const scope = await tx.doc(ResourceScope, conversation.id);
      for (const id of ids) if (!scope.fileEntryIds.includes(id)) scope.fileEntryIds.push(id);
    }, context);
  }

  async liveInputs(sessionId: string, context: Context = BACKGROUND_CONTEXT) {
    const conversation = await this.requireSession(sessionId, context);
    const live = await this.harness.snapshot(LiveDoc, conversation.id, context);
    return this.submissions(live?.run?.inputs ?? [], context);
  }

  async submissions(ids: readonly SubmissionId[], context: Context = BACKGROUND_CONTEXT) {
    return Promise.all(
      ids.map(async (id) => {
        const submission = await this.harness.submission(id, context);
        if (!submission) throw new Error('A Pi run references a missing submission.');
        const record = await submission.status(context);
        return { record, metadata: await this.submissionMetadata(record, context) };
      }),
    );
  }

  /** Immutable full-history slice, preserving fork visibility and stopping at the next input. */
  async turnEntries(
    sessionId: string,
    record: SubmissionRecord,
    context: Context = BACKGROUND_CONTEXT,
    through?: EntryId,
  ) {
    if (record.entry === undefined) return [];
    const conversation = await this.requireSession(sessionId, context);
    if (!(await this.storage.entry(conversation.id, record.entry, context))) return [];
    const entries: EntryRecord[] = [];
    let next: Cursor | undefined;
    const maxEntryId = through ?? (await this.answerBoundary(sessionId, record, context));
    do {
      const page = await this.history(sessionId, 256, next, context, {
        minEntryId: record.entry,
        ...(maxEntryId !== undefined ? { maxEntryId } : {}),
      });
      const inputs = new Set(
        page.submissions
          .filter(({ record: item }) => item.type === 'input')
          .map(({ record: item }) => item.entry),
      );
      for (const entry of page.entries) {
        if (entry.id > record.entry && inputs.has(entry.id)) {
          entries.length = 0;
          continue;
        }
        entries.push(entry);
        if (entry.id === record.entry) return entries.toReversed();
      }
      next = page.next;
    } while (next);
    return [];
  }

  /** Resolve app choices from Pi's persisted provider affinity, including after a process restart. */
  async requestOptions(
    providerSessionId: string | undefined,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    if (!providerSessionId)
      throw new Error('A durable provider request needs its session identity.');
    const options = await this.harness.snapshot(RequestOptions, providerSessionId, context);
    if (!options) throw new Error('The durable provider request has no application configuration.');
    return RuntimeOptionsSchema.parse(options.value);
  }

  async configure(
    sessionId: string,
    agent: AgentChange,
    options: RuntimeOptions,
    context: Context = BACKGROUND_CONTEXT,
    configuration?: JsonObject,
    initialInstructions: readonly RuntimePromptSection[] = [],
  ): Promise<void> {
    const conversation = await this.requireSession(sessionId, context);
    await conversation.commit(async (tx) => {
      const provider = await tx.doc(ProviderDoc, conversation.id);
      const request = await tx.doc(RequestOptions, provider.sessionId, jsonOptions(options));
      const toolInstructions = await tx.doc(ToolInstructions, conversation.id);
      if (configuration) {
        const blueprint = await tx.doc(Configuration, sessionId, configuration);
        blueprint.value = configuration;
      }
      request.value = jsonOptions(options);
      toolInstructions.sections = [...initialInstructions];
      await configure(tx, conversation.id, agent);
    }, context);
  }

  async submit(
    sessionId: string,
    draft: InputSubmissionDraft & { requestId: string },
    metadata: JsonObject,
    displayIds?: { userMessageId: string; assistantMessageId: string },
    context: Context = BACKGROUND_CONTEXT,
  ) {
    const { id } = await this.admitInput(sessionId, draft, metadata, displayIds, context);
    return (await this.harness.submission(id, context))!;
  }

  /** Commit display identity, queue order and native admission together. */
  async admitInput(
    sessionId: string,
    draft: InputSubmissionDraft & { requestId: string },
    metadata: JsonObject,
    displayIds?: { userMessageId: string; assistantMessageId: string },
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<{ id: SubmissionId; selection?: RuntimeQueueSelection }> {
    const conversation = await this.requireSession(sessionId, context);
    if (!draft.requestId.trim()) throw new Error('A durable submission needs a stable requestId.');
    return conversation.commit(async (tx) => {
      const document = await tx.doc(
        SubmissionMetadata,
        metadataKey(conversation.id, draft.requestId),
        metadata,
      );
      if (
        canonicalJson(admissionMetadata(document.value)) !==
        canonicalJson(admissionMetadata(metadata))
      )
        throw new Error('A submission requestId cannot be reused with different display metadata.');
      if (displayIds) {
        for (const [role, messageId] of [
          ['user', displayIds.userMessageId],
          ['assistant', displayIds.assistantMessageId],
        ] as const) {
          if (!messageId.trim())
            throw new Error('A durable display message needs a stable identity.');
          const alias = await tx.doc(MessageBinding, metadataKey(conversation.id, messageId), {
            requestId: draft.requestId,
            role,
          });
          if (alias.requestId !== draft.requestId || alias.role !== role)
            throw new Error('A display message identity cannot belong to two submissions.');
        }
      }
      const existing = await tx.submissionByRequest(conversation.id, draft.requestId);
      if (existing || draft.whenIdle === 'reject' || (await tx.doc(LiveDoc, conversation.id)).run)
        return { id: await conversation.admit(tx, draft) };

      const inbox = await tx.doc(InboxDoc, conversation.id);
      const held = inbox.items.filter((item) => item.mode !== 'write');
      if (!held.length) return { id: await conversation.admit(tx, draft) };

      await this.demoteQueuedSteers(tx, conversation.id, inbox);
      const first = await this.queuedMetadata(tx, conversation.id, held[0]!.id);
      const last = await this.queuedMetadata(tx, conversation.id, held.at(-1)!.id);
      const from = document.value.assistantMessageId;
      const to = last?.value.assistantMessageId;
      const firstParent = (first?.value.metadata as JsonObject | undefined)?.parentMessageId;
      if (first && typeof from === 'string' && firstParent !== undefined) {
        setInputParent(document.value, firstParent);
        setInputParent(first.value, from);
      }

      // Idle admission normally picks the oldest queued input. Hold user items within the
      // transaction so native admission processes any pending writes and places this input alone.
      inbox.items = inbox.items.filter((item) => item.mode === 'write');
      const id = await conversation.admit(tx, draft);
      inbox.items.push(...held);
      return {
        id,
        ...(typeof from === 'string' && typeof to === 'string' ? { selection: { from, to } } : {}),
      };
    }, context);
  }

  /** Keep admission metadata immutable for request replay while letting execution record overlays. */
  async patchSubmissionMetadata(record: SubmissionRecord, patch: JsonObject) {
    const { conversationId, requestId } = record;
    if (!requestId) throw new Error('Patching submission metadata requires a durable request.');
    await this.harness.commit(async (tx) => {
      const document = await tx.doc(SubmissionMetadata, metadataKey(conversationId, requestId), {});
      if (document.value.requestId !== requestId)
        throw new Error('The durable submission is missing.');
      document.metadataOverlay = { ...document.metadataOverlay, ...patch };
    }, BACKGROUND_CONTEXT);
  }

  async submissionMetadata(record: SubmissionRecord, context: Context = BACKGROUND_CONTEXT) {
    if (record.requestId === undefined) return undefined;
    const document = await this.harness.snapshot(
      SubmissionMetadata,
      metadataKey(record.conversationId, record.requestId),
      context,
    );
    if (!document?.metadataOverlay && !document?.executedAutoModelPlan) return document?.value;
    return {
      ...document.value,
      metadata: {
        ...(document.value.metadata as JsonObject),
        ...(document.executedAutoModelPlan
          ? { autoModelPlan: document.executedAutoModelPlan }
          : {}),
        ...document.metadataOverlay,
      },
    } as JsonObject;
  }

  /** A fork before an edit retains the original answer; later forks include its override entry. */
  async answerBoundary(
    sessionId: string,
    record: SubmissionRecord,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    const next = (await this.nextInput(sessionId, record, context))?.record.entry;
    if (next !== undefined) {
      return (
        await this.history(sessionId, 1, undefined, context, { maxEntryId: (next - 1) as EntryId })
      ).entries[0]?.id;
    }
    if (record.type !== 'input' || record.status !== 'done') return undefined;
    const conversation = await this.requireSession(sessionId, context);
    const metadata =
      record.requestId === undefined
        ? undefined
        : await this.harness.snapshot(
            SubmissionMetadata,
            metadataKey(record.conversationId, record.requestId),
            context,
          );
    const edited = metadata?.editBoundary as EntryId | undefined;
    return edited !== undefined && (await this.storage.entry(conversation.id, edited, context))
      ? edited
      : record.answer;
  }

  async nextInput(
    sessionId: string,
    record: SubmissionRecord,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    if (record.entry === undefined) return undefined;
    const conversation = await this.requireSession(sessionId, context);
    const next = await this.harness.commit(async () => {
      const candidates: SubmissionRecord[] = [];
      let origin: ConversationId | undefined = conversation.id;
      while (origin !== undefined) {
        const index = await this.submissionIndex(origin, context);
        for (const [entry, input] of index.entries)
          if (input.type === 'input' && entry > record.entry!) candidates.push(input);
        origin = (await this.storage.conversation(origin, context))?.parent?.conversationId;
      }
      // Correlation is cached; read only candidate boundaries, not every later model/tool body.
      for (const candidate of candidates.sort((a, b) => a.entry! - b.entry!))
        if (await this.storage.entry(conversation.id, candidate.entry!, context)) return candidate;
      return undefined;
    }, context);
    return next
      ? { record: next, metadata: await this.submissionMetadata(next, context) }
      : undefined;
  }

  /** A fork through `at` cannot see a later edit of the history it inherits. */
  async editedAfter(sessionId: string, at: EntryId, context: Context = BACKGROUND_CONTEXT) {
    const conversation = await this.requireSession(sessionId, context);
    return this.harness.commit(async (tx) => {
      let cursor: Cursor | undefined;
      do {
        const page = await tx.scanEntries(
          { conversationId: conversation.id, minEntryId: (at + 1) as EntryId },
          256,
          cursor,
        );
        if (page.items.some((entry) => entry.edits?.some((edit) => edit.target <= at))) return true;
        cursor = page.next;
      } while (cursor !== undefined);
      return false;
    }, context);
  }

  /**
   * Host admission is locked and all work is stopped before appending this immutable override.
   * `latest` is the copy's own newest answer; its boundary then covers the edit for later forks.
   */
  async editReply(
    sessionId: string,
    input: {
      latest: SubmissionRecord | undefined;
      revision: number;
      tail: EntryId;
      edits: readonly ContextEdit[];
    },
    context: Context = BACKGROUND_CONTEXT,
  ) {
    const conversation = await this.requireSession(sessionId, context);
    const { latest } = input;
    await this.harness.commit(async (tx) => {
      const binding = await tx.doc(SessionBinding, sessionId, input.revision);
      const newest = await tx.scanEntries(
        { conversationId: conversation.id, order: 'descending' },
        1,
      );
      if (binding.revision !== input.revision || newest.items[0]?.id !== input.tail)
        throw new Error('The working context changed before the edit.');
      const entry = await tx.appendEntry(conversation.id, {
        kind: PI_REPLY_EDIT_KIND,
        edits: input.edits,
      });
      if (latest?.conversationId === conversation.id && latest.requestId !== undefined) {
        const metadata = await tx.doc(
          SubmissionMetadata,
          metadataKey(conversation.id, latest.requestId),
          {},
        );
        metadata.editBoundary = entry.id;
      }
      // Until Cherry commits this same revision, recovery rejects this copy.
      binding.revision = input.revision + 1;
    }, context);
  }

  /** Inherited aliases stay in their source. The visible input boundary prevents future-history leakage. */
  async submissionForMessage(
    sessionId: string,
    messageId: string,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    const target = await this.requireSession(sessionId, context);
    let origin: ConversationId | undefined = target.id;
    while (origin !== undefined) {
      const current: ConversationId = origin;
      const alias = await this.harness.snapshot(
        MessageBinding,
        metadataKey(current, messageId),
        context,
      );
      if (alias) {
        const record = await this.harness.commit(
          (tx) => tx.submissionByRequest(current, alias.requestId),
          context,
        );
        if (
          record &&
          ((record.entry !== undefined &&
            (await this.storage.entry(target.id, record.entry, context))) ||
            (origin === target.id && record.entry === undefined))
        ) {
          return {
            record,
            role: alias.role,
            metadata: await this.submissionMetadata(record, context),
          };
        }
      }
      origin = (await this.storage.conversation(current, context))?.parent?.conversationId;
    }
    return undefined;
  }

  async inputRecord(sessionId: string, requestId: string, context: Context = BACKGROUND_CONTEXT) {
    const conversation = await this.requireSession(sessionId, context);
    return this.harness.commit((tx) => tx.submissionByRequest(conversation.id, requestId), context);
  }

  /** Resolve capabilities by the durable run that owns the task, rather than a stale closure. */
  async inputsForTask(
    api: Pick<HookApi, 'conversationId' | 'snapshot'>,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    const live = await api.snapshot(LiveDoc, api.conversationId, context);
    return Promise.all(
      (live?.run?.inputs ?? []).map(async (id) => {
        const submission = await this.harness.submission(id, context);
        if (!submission) throw new Error('A live Pi run references a missing submission.');
        const record = await submission.status(context);
        return { record, metadata: await this.submissionMetadata(record, context) };
      }),
    );
  }

  private async queuedMetadata(tx: Tx, conversationId: ConversationId, id: SubmissionId) {
    const record = await tx.submission(id);
    if (record?.requestId)
      return tx.doc(SubmissionMetadata, metadataKey(conversationId, record.requestId), {});
  }

  private async demoteQueuedSteers(
    tx: Tx,
    conversationId: ConversationId,
    inbox: Draft<InboxState>,
  ) {
    for (const item of inbox.items) {
      if (item.mode !== 'steer') continue;
      const document = await this.queuedMetadata(tx, conversationId, item.id);
      const metadata = document?.value.metadata as JsonObject | undefined;
      if (metadata) delete metadata.steer;
      item.mode = 'followUp';
    }
  }

  /** Queued withdrawal never turns into cancellation of an already placed run. */
  async withdrawInput(sessionId: string, requestId: string, context: Context = BACKGROUND_CONTEXT) {
    const conversation = await this.requireSession(sessionId, context);
    return conversation.commit(async (tx) => {
      const record = await tx.submissionByRequest(conversation.id, requestId);
      if (!record) return 'not_found' as const;
      if (record.status !== 'queued')
        return record.status === 'placed' ? ('already_placed' as const) : ('settled' as const);
      const removed = await tx.doc(SubmissionMetadata, metadataKey(conversation.id, requestId), {});
      const parent = (removed.value.metadata as JsonObject | undefined)?.parentMessageId;
      const inbox = await tx.doc(InboxDoc, conversation.id);
      // Read and repair successors in the same native commit as withdrawal. A promotion may
      // have moved this input since the UI/Host captured it; only this predecessor is authoritative.
      for (const item of inbox.items) {
        if (item.id === record.id || item.mode === 'write') continue;
        const document = await this.queuedMetadata(tx, conversation.id, item.id);
        const metadata = document?.value.metadata as JsonObject | undefined;
        if (
          document &&
          metadata?.parentMessageId === removed.value.assistantMessageId &&
          parent !== undefined
        )
          setInputParent(document.value, parent);
      }
      inbox.items = inbox.items.filter((item) => item.id !== record.id);
      tx.settleSubmission(record.id, { status: 'unanswered', reason: 'aborted' });
      return 'aborted' as const;
    }, context);
  }

  async inputParents(
    sessionId: string,
    userMessageIds: readonly string[],
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<RuntimeInputParent[]> {
    const conversation = await this.requireSession(sessionId, context);
    return conversation.commit(async (tx) => {
      const result: RuntimeInputParent[] = [];
      for (const id of userMessageIds) {
        const binding = await tx.doc(MessageBinding, metadataKey(conversation.id, id), {
          requestId: '',
          role: 'user',
        });
        if (!binding.requestId) continue;
        const document = await tx.doc(
          SubmissionMetadata,
          metadataKey(conversation.id, binding.requestId),
          {},
        );
        const value = document.value;
        const parent = (value.metadata as JsonObject | undefined)?.parentMessageId;
        if (
          typeof value.userMessageId === 'string' &&
          typeof value.assistantMessageId === 'string' &&
          (typeof parent === 'string' || parent === null)
        )
          result.push({
            userMessageId: value.userMessageId,
            assistantMessageId: value.assistantMessageId,
            parentMessageId: parent,
          });
      }
      return result;
    }, context);
  }

  /** Replace a queued input atomically; native admission owns boundaries and request deduplication. */
  async steerInput(
    sessionId: string,
    requestId: string,
    context: Context = BACKGROUND_CONTEXT,
    onStarting?: (requestId: string) => void,
  ): Promise<{
    status: 'accepted' | 'already-started' | 'not-found';
    selection?: RuntimeQueueSelection;
  }> {
    const conversation = await this.requireSession(sessionId, context);
    return conversation.commit(async (tx) => {
      const original = await tx.submissionByRequest(conversation.id, requestId);
      if (!original) return { status: 'not-found' as const };
      const replacementId = `${requestId}:steer`;
      if (await tx.submissionByRequest(conversation.id, replacementId))
        return { status: 'accepted' as const };
      if (original.status !== 'queued') return { status: 'already-started' as const };
      const inbox = await tx.doc(InboxDoc, conversation.id);
      const live = await tx.doc(LiveDoc, conversation.id);
      if (!live.run) await this.demoteQueuedSteers(tx, conversation.id, inbox);
      const item = inbox.items.find((candidate) => candidate.id === original.id);
      if (!item || item.mode === 'write') return { status: 'not-found' as const };
      const originalMetadata = await tx.doc(
        SubmissionMetadata,
        metadataKey(conversation.id, requestId),
        {},
      );
      const nextMetadata = await tx.doc(
        SubmissionMetadata,
        metadataKey(conversation.id, replacementId),
        {
          ...originalMetadata.value,
          requestId: replacementId,
          // Only mark a promotion as a steer while a run is live; starting a paused follow-up from
          // idle begins an independent turn and must not reclassify an earlier aborted turn.
          metadata: {
            ...(originalMetadata.value.metadata as JsonObject),
            ...(live.run ? { steer: true } : {}),
          },
        },
      );
      const aliases = await Promise.all(
        [originalMetadata.value.userMessageId, originalMetadata.value.assistantMessageId].map(
          (id, index) =>
            tx.doc(MessageBinding, metadataKey(conversation.id, id as string), {
              requestId,
              role: index === 0 ? 'user' : 'assistant',
            }),
        ),
      );
      const queued = await Promise.all(
        inbox.items
          .filter((entry) => entry.mode !== 'write')
          .map(async (entry) => {
            const document = await this.queuedMetadata(tx, conversation.id, entry.id);
            if (!document) throw new Error('A queued input has no request identity.');
            return { entry, document };
          }),
      );
      const oldParents = new Set(
        queued.map(
          ({ document }) => (document.value.metadata as JsonObject | undefined)?.parentMessageId,
        ),
      );
      const oldTail = queued.find(
        ({ document }) => !oldParents.has(document.value.assistantMessageId),
      )?.document.value.assistantMessageId;
      const activeId = live.run?.inputs.at(-1);
      const active = activeId === undefined ? undefined : await tx.submission(activeId);
      const activeMetadata = active?.requestId
        ? await tx.doc(SubmissionMetadata, metadataKey(conversation.id, active.requestId), {})
        : undefined;
      const queuedAnswers = new Set(
        queued.map(({ document }) => document.value.assistantMessageId),
      );
      const first = queued.find(
        ({ document }) =>
          !queuedAnswers.has(
            (document.value.metadata as JsonObject | undefined)?.parentMessageId ?? null,
          ),
      );
      let parent =
        activeMetadata?.value.assistantMessageId ??
        (first?.document.value.metadata as JsonObject | undefined)?.parentMessageId ??
        null;
      const before = queued.filter(
        ({ entry }) => entry.id !== original.id && entry.mode === 'steer',
      );
      const after = queued.filter(
        ({ entry }) => entry.id !== original.id && entry.mode === 'followUp',
      );
      for (const document of [
        ...before.map((entry) => entry.document),
        nextMetadata,
        ...after.map((entry) => entry.document),
      ]) {
        setInputParent(document.value, parent);
        parent = document.value.assistantMessageId;
      }
      // Native final boundaries preserve inbox order when taking steers and a follow-up together.
      // Hold follow-ups aside inside this commit so admission appends the new steer after older
      // steers, matching the parent chain above. If the run just ended, native admission starts
      // the steer first; restoring the follow-ups in the same commit keeps them durable and queued.
      inbox.items = inbox.items.filter(
        (entry) => entry.id !== original.id && entry.mode !== 'followUp',
      );
      const wasIdle = !live.run;
      await conversation.admit(tx, {
        type: 'input',
        requestId: replacementId,
        content: item.content,
        ...(item.entry ? { entry: item.entry } : {}),
        whenBusy: 'steer',
      });
      inbox.items.push(...after.map(({ entry }) => entry));
      tx.settleSubmission(original.id, { status: 'unanswered', reason: 'aborted' });
      originalMetadata.value.supersededBy = replacementId;
      for (const alias of aliases) alias.requestId = replacementId;
      if (wasIdle) onStarting?.(replacementId);
      return {
        status: 'accepted' as const,
        ...(typeof oldTail === 'string' && typeof parent === 'string' && oldTail !== parent
          ? { selection: { from: oldTail, to: parent } }
          : {}),
      };
    }, context);
  }

  /** Discover working copies so the Host can compare their revisions with Cherry before recovery. */
  async sessions(context: Context = BACKGROUND_CONTEXT) {
    const sessions: { sessionId: string; binding: Readonly<PiSessionBinding> }[] = [];
    let next: Cursor | undefined;
    do {
      const page = await this.storage.scanDocuments(
        { scope: { kind: 'session' }, at: 'current', kind: SessionBinding.definition.kind },
        256,
        next,
        context,
      );
      for (const document of page.items) {
        if (document.key === undefined) continue;
        const binding = await this.binding(document.key, context);
        if (binding?.conversationId !== undefined && binding.conversationId !== null)
          sessions.push({ sessionId: document.key, binding });
      }
      next = page.next;
    } while (next);
    return sessions;
  }

  /**
   * Full, fork-aware history, including entries outside the active compaction/reset context.
   * Inherited entries retain their original conversationId; their display IDs are read there.
   */
  async history(
    sessionId: string,
    limit: number,
    cursor?: Cursor,
    context: Context = BACKGROUND_CONTEXT,
    range: { minEntryId?: EntryId; maxEntryId?: EntryId } = {},
  ): Promise<PiHistoryPage> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 256)
      throw new Error('A Pi history page must contain between 1 and 256 entries.');
    const conversation = await this.requireSession(sessionId, context);
    const { page, records } = await this.harness.commit(async (tx) => {
      const page = await tx.scanEntries(
        { conversationId: conversation.id, ...range },
        limit,
        cursor,
      );
      const visible = new Set(page.items.map((entry) => entry.id));
      const origins = new Set(page.items.map((entry) => entry.conversationId));
      origins.add(conversation.id);
      const records: SubmissionRecord[] = [];
      // Read under the Session line: no native commit can interleave the page and its correlation.
      for (const origin of origins) {
        const index = await this.submissionIndex(origin, context);
        for (const id of visible) {
          const record = index.entries.get(id);
          if (record) records.push(record);
        }
        if (origin === conversation.id) records.push(...index.queued.values());
      }
      return { page, records };
    }, context);
    const submissions = await Promise.all(
      records.map(async (record) => ({
        record,
        metadata: await this.submissionMetadata(record, context),
      })),
    );
    return { entries: page.items, ...(page.next ? { next: page.next } : {}), submissions };
  }

  async watch(sessionId: string, context: Context = BACKGROUND_CONTEXT) {
    const conversation = await this.requireSession(sessionId, context);
    return conversation.watch(context);
  }

  /** Read the effective context, including compaction, reset and reply edits, at a watch frame. */
  async contextUsageEstimate(sessionId: string, at: EntryId) {
    const conversation = await this.requireSession(sessionId, BACKGROUND_CONTEXT);
    const recent = await this.estimateContextTail(conversation, at);
    if (recent) return recent;
    const view = await conversation.context(BACKGROUND_CONTEXT, { at });
    const estimate = estimatePiContextUsage(view.messages);
    return {
      tokens: estimate.tokens,
      ...(estimate.lastUsageIndex === null || estimate.trailingTokens > 0
        ? { estimated: true }
        : {}),
    };
  }

  private async estimateContextTail(
    conversation: Conversation,
    at: EntryId,
  ): Promise<{ tokens: number; estimated?: true } | undefined> {
    const context = BACKGROUND_CONTEXT;
    const head = await conversation.commit(async (tx) => {
      await tx.waitForEntryPublication(conversation.id);
      return this.storage.findLatestHeadMarker(conversation.id, at, context);
    }, context);
    const query = {
      order: 'descending',
      maxEntryId: at,
      ...(head ? { minEntryId: head.id } : {}),
    } as const;
    let tokens = 0;
    const toolResults = new Map<string, number>();
    let cursor: Cursor | undefined;
    do {
      const page = await conversation.entries(query, 16, cursor, context);
      if (!cursor && page.items[0]?.id !== at)
        throw new Error(`Entry ${at} is not visible from conversation ${conversation.id}`);
      for (const entry of page.items) {
        const result = estimateEntryTail(entry, tokens, toolResults);
        if (result === undefined) return undefined;
        if (result.measured) {
          // A newer compaction summary can invalidate a retained usage measurement.
          if (head?.model?.some((message) => message.timestamp > result.timestamp))
            return undefined;
          // A rebuilt checkpoint places its summary immediately after an empty reset.
          if (head && !head.model?.length && entry.id > head.id) {
            const prefix = await conversation.entries(
              {
                order: 'ascending',
                minEntryId: (head.id + 1) as EntryId,
                maxEntryId: (entry.id - 1) as EntryId,
              },
              2,
              undefined,
              context,
            );
            if (
              prefix.items.some((item) =>
                item.model?.some((message) => message.timestamp > result.timestamp),
              )
            )
              return undefined;
          }
          return { tokens: result.tokens, ...(result.estimated ? { estimated: true } : {}) };
        }
        tokens = result.tokens;
      }
      cursor = page.next;
    } while (cursor !== undefined);
    return { tokens, estimated: true };
  }

  /** Restore an idle observer's branch anchor, even when compaction removed the input from context. */
  async latestInput(sessionId: string, through: EntryId) {
    const [latest] = await this.placedInputs(sessionId, { limit: 1, maxEntryId: through });
    return latest;
  }

  /** Correlate a visible retained entry with the original submission, including fork origins. */
  async inputMetadataForEntry(entry: EntryRecord) {
    const record = await this.harness.commit(async () => {
      const index = await this.submissionIndex(entry.conversationId, BACKGROUND_CONTEXT);
      return index.entries.get(entry.id);
    }, BACKGROUND_CONTEXT);
    return record?.type === 'input' ? this.submissionMetadata(record) : undefined;
  }

  async placedInputs(
    sessionId: string,
    query: { limit: number; maxEntryId?: EntryId; requestIds?: readonly string[] },
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<{ record: SubmissionRecord; metadata?: JsonObject }[]> {
    const requestIds = query.requestIds && new Set(query.requestIds);
    if (!Number.isSafeInteger(query.limit) || query.limit < 1 || requestIds?.size === 0) return [];
    const conversation = await this.requireSession(sessionId, context);
    const matched = await this.harness.commit(async (tx) => {
      // The publication observer updates the submission index before the wait resolves.
      if (!requestIds) await tx.waitForEntryPublication(conversation.id);

      const records: SubmissionRecord[] = [];
      // Global entry IDs increase. Each fork's own entries are newer than its inherited prefix.
      for await (const { origin, upper } of this.forkLineage(
        conversation.id,
        query.maxEntryId,
        context,
      )) {
        const candidates: SubmissionRecord[] = [];
        if (requestIds) {
          for (const requestId of requestIds) {
            const input = await tx.submissionByRequest(origin, requestId);
            if (input?.type === 'input' && input.entry !== undefined && input.entry <= upper)
              candidates.push(input);
          }
        } else {
          const index = await this.submissionIndex(origin, context);
          for (const [entry, input] of index.entries)
            if (input.type === 'input' && entry <= upper) candidates.push(input);
        }
        for (const candidate of candidates.sort((a, b) => b.entry! - a.entry!)) {
          if (!(await this.storage.entry(conversation.id, candidate.entry!, context))) continue;
          records.push(candidate);
          if (records.length === query.limit) return records;
        }
      }
      return records;
    }, context);
    return Promise.all(
      matched.map(async (record) => ({
        record,
        metadata: await this.submissionMetadata(record, context),
      })),
    );
  }

  /** Register before attaching the view: a coalesced watch can miss a whole short run. */
  async observeSubmissions(
    sessionId: string,
    listener: (records: readonly SubmissionRecord[]) => void,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    const conversation = await this.requireSession(sessionId, context);
    const observation = this.harness.observeCommits({
      advance: (publication) => {
        const records = publication.changes.flatMap((change) =>
          change.type === 'submission' && change.value.conversationId === conversation.id
            ? [change.value]
            : [],
        );
        if (records.length) listener(records);
      },
      end: () => {},
    });
    return () => observation.detach();
  }

  observePendingInteractions(conversationId: ConversationId, listener: () => void) {
    const observation = this.harness.observeCommits({
      advance: ({ changes }) => {
        if (
          changes.some(
            (change) =>
              change.type === 'document' &&
              change.conversationId === conversationId &&
              (change.record.kind === PiPendingApprovalsDoc.definition.kind ||
                change.record.kind === PiPendingQuestionsDoc.definition.kind),
          )
        )
          listener();
      },
      end: () => {},
    });
    return () => observation.detach();
  }

  observeSubmissionMetadata(listener: () => void) {
    const observation = this.harness.observeCommits({
      advance: ({ changes }) => {
        if (
          changes.some(
            (change) =>
              change.type === 'document' &&
              change.record.kind === SubmissionMetadata.definition.kind,
          )
        )
          listener();
      },
      end: () => {},
    });
    return () => observation.detach();
  }

  snapshotDocument<T extends JsonObject>(
    token: ConversationDocToken<T>,
    conversationId: ConversationId,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    return this.harness.snapshot(token, conversationId, context);
  }

  commit(change: (tx: Tx) => Promise<void>, context: Context) {
    return this.harness.commit(change, context);
  }

  async commitConversation<T>(
    sessionId: string,
    change: (tx: Tx, conversationId: ConversationId) => Promise<T>,
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<T> {
    const conversation = await this.requireSession(sessionId, context);
    return conversation.commit((tx) => change(tx, conversation.id), context);
  }

  async stop(sessionId: string, requestId: string, context: Context = BACKGROUND_CONTEXT) {
    const conversation = await this.requireSession(sessionId, context);
    while (true) {
      const taskId = await conversation.commit(async (tx) => {
        const record = await tx.submissionByRequest(conversation.id, requestId);
        const { run } = await tx.doc(LiveDoc, conversation.id);
        return record && run?.inputs.includes(record.id) ? run.taskId : undefined;
      }, context);
      if (taskId === undefined) return;
      // The native abort transaction can only mark this ID. A successor run has its own task.
      await this.harness.abortTask(taskId, context);
      const { state } = await this.harness.waitForTask(taskId, context);
      if (state.outcome.status === 'aborted') {
        const idle = await conversation.commit(async (tx) => {
          const { run } = await tx.doc(LiveDoc, conversation.id);
          if (run) return false;
          await this.demoteQueuedSteers(
            tx,
            conversation.id,
            await tx.doc(InboxDoc, conversation.id),
          );
          return true;
        }, context);
        if (idle) await this.reconcileStrandedWork(conversation.id, context);
        return;
      }
      // A tool boundary can hand the same placed input to another task before the mark.
      // Recheck submission ownership so only a continuation of this request can be stopped.
    }
  }

  async abort(
    sessionId: string,
    context: Context = BACKGROUND_CONTEXT,
  ): Promise<ConversationAbortResult> {
    const conversation = await this.requireSession(sessionId, context);
    // Explicit deletion and retirement also withdraw inputs persisted with the old keep flag.
    await conversation.commit(async (tx) => {
      const inbox = await tx.doc(InboxDoc, conversation.id);
      for (const item of inbox.items)
        if (item.mode !== 'write' && item.onAbort) delete item.onAbort;
    }, context);
    const result = await conversation.abort(context, { background: true });
    await this.reconcileStrandedWork(conversation.id, context);
    return result;
  }

  async compactContext(sessionId: string, signal: AbortSignal) {
    const context = withAbortSignal(signal, BACKGROUND_CONTEXT);
    const conversation = await this.requireSession(sessionId, context);
    const { id } = conversation;
    this.compactionWaiters.set(id, (this.compactionWaiters.get(id) ?? 0) + 1);
    try {
      return await this.compactConversation(conversation, context);
    } finally {
      const remaining = this.compactionWaiters.get(id)! - 1;
      if (remaining) this.compactionWaiters.set(id, remaining);
      else this.compactionWaiters.delete(id);
    }
  }

  private async compactConversation(conversation: Conversation, context: Context) {
    const live = await this.harness.snapshot(LiveDoc, conversation.id, context);
    const background =
      !live?.run &&
      live?.compactions?.length === 1 &&
      !live.compactions[0]!.blocking &&
      live.compactions[0]!.trigger !== 'manual'
        ? live.compactions[0]!.taskId
        : undefined;
    if (live?.run || (live?.compactions?.length && !background)) return 'busy' as const;
    try {
      const task = background ?? (await conversation.compact(undefined, context));
      const { state } = await this.harness.waitForTask(task, context);
      if (state.outcome.status !== 'completed') {
        const failure =
          state.outcome.status === 'failed'
            ? (readPiCompactionFailure(state.outcome.error.detail) ??
              readPiCompactionFailure(state.outcome.error.message))
            : undefined;
        if (failure) throw new PiCompactionError(failure);
        throw new Error('The conversation could not be summarized.');
      }
      const { entryId, submissionId } = state.outcome.result;
      if (submissionId !== undefined) {
        const submission = await this.harness.submission(submissionId, context);
        if ((await submission?.wait(context))?.status !== 'done')
          throw new Error('The summary could not be committed.');
        return 'compacted' as const;
      }
      return entryId !== undefined ? ('compacted' as const) : ('unchanged' as const);
    } finally {
      if (!background && context.abortSignal?.aborted) await conversation.abort(BACKGROUND_CONTEXT);
    }
  }

  /**
   * Pi leaves writes queued when abort removes their next placement boundary. Only a completed
   * compaction's own receipt can identify such a write, even after its Cherry binding is gone.
   */
  async reconcileStrandedWork(
    onlyConversation?: ConversationId,
    context: Context = BACKGROUND_CONTEXT,
  ) {
    // Observe before inspection. A new task or input can invalidate the proof between
    // reads, even if it has no run or inbox item yet.
    const busy = new Set<ConversationId>();
    const observation = this.harness.observeCommits({
      advance: ({ changes }) => {
        for (const change of changes) {
          if (
            change.type === 'task' ||
            (change.type === 'submission' && change.value.type !== 'write')
          )
            busy.add(change.value.conversationId);
          if (
            change.type === 'document' &&
            change.conversationId !== undefined &&
            change.record.kind === LiveDoc.definition.kind
          )
            busy.add(change.conversationId);
        }
      },
      end: () => {},
    });
    const isBusy = (id: ConversationId) => busy.has(id) || this.compactionWaiters.has(id);
    try {
      const { tasks, submissions } = await this.harness.inspect(context);
      const unfinishedTasks = new Set<TaskId>();
      for (const { record } of tasks) {
        unfinishedTasks.add(record.id);
        busy.add(record.conversationId);
      }
      for (const submission of submissions)
        if (submission.type !== 'write') busy.add(submission.conversationId);

      let withdrawn = 0;
      for (const submission of submissions) {
        const { conversationId, id } = submission;
        if (onlyConversation !== undefined && conversationId !== onlyConversation) continue;
        if (submission.type !== 'write' || submission.status !== 'queued') continue;
        if (isBusy(conversationId)) continue;
        if (!(await this.isStrandedCompactionWrite(submission, unfinishedTasks, context))) continue;
        if (isBusy(conversationId)) continue;
        if ((await this.harness.abortSubmission(id, context, conversationId)) === 'aborted')
          withdrawn++;
      }
      return withdrawn;
    } finally {
      observation.detach();
    }
  }

  private async isStrandedCompactionWrite(
    { conversationId, requestId, id }: SubmissionRecord,
    unfinishedTasks: ReadonlySet<TaskId>,
    context: Context,
  ) {
    const match = requestId?.match(/^compaction:(\d+)$/);
    if (!match) return false;
    const taskId = Number(match[1]);
    if (!Number.isSafeInteger(taskId) || taskId <= 0) return false;
    const task = await this.harness.getTask(taskId as TaskId<CompactionResult>, context);
    if (
      task?.conversationId !== conversationId ||
      task.kind !== CompactionTask.definition.name ||
      task.state.status !== 'terminal' ||
      task.state.outcome.status !== 'completed' ||
      task.state.outcome.result?.submissionId !== id
    )
      return false;

    const conversation = await this.storage.conversation(conversationId, context);
    if (!conversation) return false;
    if (conversation.owner) {
      if (unfinishedTasks.has(conversation.owner.taskId)) return false;
      const owner = await this.harness.getTask(conversation.owner.taskId, context);
      if (
        owner?.state.status !== 'terminal' ||
        owner.conversationId !== conversation.owner.conversationId
      )
        return false;
    }
    const live = await this.harness.snapshot(LiveDoc, conversationId, context);
    if (live?.run || live?.compactions?.length) return false;
    const inbox = await this.harness.snapshot(InboxDoc, conversationId, context);
    return (
      inbox?.items.some(
        (item) =>
          item.id === id && item.mode === 'write' && item.entry.kind === CompactionEntry.kind,
      ) ?? false
    );
  }

  inspect(context: Context = BACKGROUND_CONTEXT) {
    return this.harness.inspect(context);
  }

  watchWork(context: Context = BACKGROUND_CONTEXT) {
    return this.harness.watchTaskGraph(context);
  }

  get closed() {
    return this.harness.closed;
  }

  /** Call only after current capabilities and approval handlers have been reconstructed. */
  resume(): void {
    this.harness.resume();
  }

  /** Closing preserves unfinished checkpoints. */
  async close(): Promise<void> {
    try {
      await this.harness.close(BACKGROUND_CONTEXT);
    } finally {
      this.unsubscribeCommits();
      this.submissionIndexes.clear();
    }
  }

  private async *forkLineage(
    origin: ConversationId,
    maxEntryId: EntryId | undefined,
    context: Context,
  ) {
    let upper = maxEntryId ?? Number.POSITIVE_INFINITY;
    while (true) {
      yield { origin, upper };
      const parent = (await this.storage.conversation(origin, context))?.parent;
      if (!parent) return;
      upper = Math.min(upper, parent.at);
      origin = parent.conversationId;
    }
  }

  /** Called on the Session line. Scan once per source; later native publications maintain it. */
  private async submissionIndex(
    origin: ConversationId,
    context: Context,
  ): Promise<SubmissionIndex> {
    const existing = this.submissionIndexes.get(origin);
    if (existing) {
      this.submissionIndexes.delete(origin);
      this.submissionIndexes.set(origin, existing);
      return existing;
    }
    const index: SubmissionIndex = { entries: new Map(), queued: new Map() };
    let next: Cursor | undefined;
    do {
      const page = await this.storage.scanSubmissions(
        { conversationId: origin },
        256,
        next,
        context,
      );
      for (const record of page.items) indexSubmission(index, record);
      next = page.next;
    } while (next);
    this.submissionIndexes.set(origin, index);
    // Bound the number of loaded sources when browsing many independent chats or deep fork trees.
    if (this.submissionIndexes.size > 8) {
      const oldest = this.submissionIndexes.keys().next().value;
      if (oldest !== undefined) this.submissionIndexes.delete(oldest);
    }
    return index;
  }

  /**
   * Retire app bindings through the public kernel API, keeping identities inherited by bound forks.
   * Retired history is reclaimed when the idle runtime file is discarded; no upstream SQL is used.
   */
  async retireSession(sessionId: string, context: Context = BACKGROUND_CONTEXT) {
    const binding = await this.binding(sessionId, context);
    if (!binding || binding.conversationId === null) return;
    const { conversationId, revision } = binding;
    const provider = await this.harness.snapshot(ProviderDoc, conversationId, context);
    const requestIds: string[] = [];
    const messageIds: string[] = [];
    // Pi 1.10 exposes tx.submission(id) but no transaction submission scan. Observe before
    // paging to include admissions racing the scan, then read their actual status in the commit.
    const candidates = new Set<SubmissionId>();
    const collect = (records: readonly SubmissionRecord[]) => {
      for (const record of records)
        if (record.status === 'queued' || record.status === 'placed') candidates.add(record.id);
    };
    const detach = await this.observeSubmissions(sessionId, collect, context);
    try {
      let next: Cursor | undefined;
      do {
        const page = await this.storage.scanSubmissions({ conversationId }, 256, next, context);
        collect(page.items);
        for (const record of page.items) {
          if (record.requestId === undefined) continue;
          requestIds.push(record.requestId);
          const value = await this.submissionMetadata(record, context);
          for (const field of ['userMessageId', 'assistantMessageId'] as const) {
            const id = value?.[field];
            if (typeof id === 'string') messageIds.push(id);
          }
        }
        next = page.next;
      } while (next);
      await this.harness.commit(async (tx) => {
        const current = await tx.doc(SessionBinding, sessionId, revision);
        if (current.conversationId !== conversationId || current.revision !== revision)
          throw new Error('The working copy changed before retirement.');

        // A table scan waits for earlier publications, including the submission observer above.
        // Check each unfinished status without loading terminal task payloads from the transcript.
        for (const status of ['pending', 'running', 'waiting', 'sleeping', 'completing'] as const) {
          const page = await tx.scanTasks({ conversationId, status }, 1);
          if (page.items.length) {
            logger.warn('Pi working copy retirement refused', {
              operation: 'pi.retire',
              reasonCode: 'unfinished_task',
              phase: status,
            });
            throw new Error('Cannot retire a Pi working copy with an unfinished task.');
          }
        }
        for (const id of candidates) {
          const record = await tx.submission(id);
          if (
            record?.conversationId === conversationId &&
            (record.status === 'queued' || record.status === 'placed')
          ) {
            logger.warn('Pi working copy retirement refused', {
              operation: 'pi.retire',
              reasonCode: 'unfinished_submission',
              phase: record.status,
            });
            throw new Error('Cannot retire a Pi working copy with an unfinished submission.');
          }
        }
        // Forks retain their ancestors' entry IDs and read display identities in those origins.
        // Scan conversations inside tx so staged concurrent forks are visible before retiring metadata.
        let inherited = false;
        let cursor: Cursor | undefined;
        do {
          const page = await tx.scanConversations({}, 256, cursor);
          for (const conversation of page.items) {
            if (conversation.parent?.conversationId === conversationId) {
              inherited = true;
              break;
            }
          }
          cursor = page.next;
        } while (cursor && !inherited);
        await tx.retireDoc(SessionBinding, sessionId);
        await tx.retireDoc(Configuration, sessionId);
        if (provider) await tx.retireDoc(RequestOptions, provider.sessionId);
        if (inherited) return;
        for (const requestId of requestIds)
          await tx.retireDoc(SubmissionMetadata, metadataKey(conversationId, requestId));
        for (const messageId of messageIds)
          await tx.retireDoc(MessageBinding, metadataKey(conversationId, messageId));
      }, context);
      this.submissionIndexes.delete(conversationId);
    } finally {
      detach();
    }
  }

  private async requireConversation(id: ConversationId, context: Context): Promise<Conversation> {
    const conversation = await this.harness.conversation(id, context);
    if (!conversation) throw new Error('A Pi session binding references missing history.');
    return conversation;
  }

  private async requireSession(sessionId: string, context: Context): Promise<Conversation> {
    const conversation = await this.conversation(sessionId, context);
    if (!conversation) throw new Error('The Pi conversation has not been created.');
    return conversation;
  }
}

function assertWorkingCopy(binding: Readonly<PiSessionBinding>) {
  if (!Number.isSafeInteger(binding.revision) || binding.revision < 0)
    throw new Error(
      'This Pi database predates Cherry-owned transcripts. Preserve it for migration; it cannot be discarded as a working copy.',
    );
}

function metadataKey(conversationId: ConversationId, requestId: string): string {
  return `${conversationId}:${requestId}`;
}

function jsonOptions(options: RuntimeOptions): JsonObject {
  return {
    ...(options.reasoningEffort !== undefined ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
  };
}

/** Predecessors and steer state can change after admission. Display identity cannot. */
function admissionMetadata(value: JsonObject): JsonObject {
  const { metadata, ...identity } = value;
  if (!metadata) return identity;
  const { parentMessageId: _parent, steer: _steer, ...stable } = metadata as JsonObject;
  return { ...identity, metadata: stable };
}

function setInputParent(value: JsonObject, parentMessageId: JsonValue) {
  value.metadata = { ...(value.metadata as JsonObject), parentMessageId };
}

/** Compare detached JSON independent of object property insertion order. */
export function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key]!)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

function indexSubmission(index: SubmissionIndex, record: SubmissionRecord): void {
  if (record.entry !== undefined) index.entries.set(record.entry, record);
  if (record.status === 'queued') index.queued.set(record.id, record);
  else index.queued.delete(record.id);
}

/** Sleeping and blocked tasks remain unfinished without holding native execution protection. */
export function hasRunnablePiTasks(graph: TaskGraph, now = Date.now()): boolean {
  return Object.values(graph.tasks).some((task) => {
    if (task.state.status === 'completing') return false;
    if (task.blocked) return false;
    if (task.abortRequested) return true;
    switch (task.state.status) {
      case 'pending':
      case 'running':
        return true;
      case 'sleeping':
        return task.state.until !== undefined && task.state.until <= now;
      case 'waiting': {
        const isSettled = (id: TaskId) => graph.tasks[String(id)] === undefined;
        return task.state.policy === 'any'
          ? task.state.on.some(isSettled)
          : task.state.on.every(isSettled);
      }
    }
  });
}
