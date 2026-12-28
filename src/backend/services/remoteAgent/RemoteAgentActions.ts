import {
  agentMethods,
  commandReceiptSchema,
  interactionResponseSchema,
  workspaceSelectionSchema,
  modelSelectionSchema,
  uploadReferencesSchema,
  attachmentDraftSubmissionSchema,
  type AgentUploadReference,
} from '@cherrystudio/remote-protocol/agent';
import { randomUUID } from 'expo-crypto';
import * as z from 'zod';

import type { RemoteAgentCommandJournal } from '@/backend/data/services/remoteAgentCommandJournal';
import { sessionCreateEffortSchema } from '@/backend/services/desktopConnections/remoteAgentProtocolExtensions';
import { JsonValueSchema } from '@/shared/contracts/agent';
import type { InteractionResponse } from '@/shared/contracts/interaction';
import type {
  RemoteAttachment,
  RemoteCommand,
  RemoteDispatchReceipt,
  RemoteStartInput,
  RemoteStartOperation,
} from '@/shared/contracts/remoteAgent';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { FileEntryIdSchema } from '@/shared/data/types/file';

import { RemoteAgentError } from './RemoteAgentError';
import { uploadProgressSchema, type SavedUpload } from './remoteUploads';

const logger = loggerService.withContext('RemoteAgent');

const AttachmentSchema = z.object({
  fileEntryId: FileEntryIdSchema,
  name: z.string(),
  mediaType: z.string(),
});
type Request = (method: string, params: unknown) => Promise<unknown>;
const ActionSchema = z.object({
  id: z.string(),
  kind: z.enum(['create', 'send', 'cancel', 'respond']),
  sessionId: z.string().optional(),
  agentId: z.string().optional(),
  userMessageId: z.string().optional(),
  text: z.string().optional(),
  attachments: z.array(AttachmentSchema).optional(),
  status: z.enum(['confirming', 'accepted', 'applied', 'rejected', 'interrupted']),
  error: z.string().optional(),
  errorMessage: z.string().max(512).optional(),
});
const RecordSchema = z.object({
  action: ActionSchema,
  receipt: commandReceiptSchema.optional(),
  uploads: z.array(uploadProgressSchema).optional(),
  method: z.string(),
  params: z.record(z.string(), JsonValueSchema),
});
const StartSchema = z
  .object({
    id: z.string(),
    draftId: z.string(),
    inputDraftId: z.string().optional(),
    dispatch: z.literal(true).optional(),
    agentId: z.string(),
    workspaceId: z.string().optional(),
    workspace: workspaceSelectionSchema.optional(),
    model: modelSelectionSchema.optional(),
    effort: sessionCreateEffortSchema.optional(),
    title: z.string().max(4096).optional(),
    text: z.string(),
    attachments: z.array(AttachmentSchema).optional(),
    createId: z.string(),
    sendId: z.string(),
    uploads: z.array(uploadProgressSchema).optional(),
    uploaded: uploadReferencesSchema.optional(),
    selectionId: z.string().optional(),
    attachmentDraft: attachmentDraftSubmissionSchema.optional(),
    status: z.enum(['pending', 'applied', 'rejected', 'interrupted']),
    sessionId: z.string().optional(),
    error: z.string().optional(),
    errorMessage: z.string().max(512).optional(),
  })
  .refine((entry) => (entry.workspaceId !== undefined) !== (entry.workspace !== undefined));
const DispatchReceiptSchema = z.object({
  id: z.string(),
  draftId: z.string(),
  status: z.enum(['applied', 'rejected', 'interrupted']),
  sessionId: z.string().optional(),
  executionId: z.string().optional(),
  error: z.string().optional(),
});
const JournalSchema = z.object({
  version: z.literal(3),
  records: z.array(RecordSchema),
  starts: z.array(StartSchema),
  dispatches: z.record(z.string(), DispatchReceiptSchema).optional(),
});
type StartEntry = z.infer<typeof StartSchema>;
type RecordEntry = z.infer<typeof RecordSchema>;
type DispatchReceipts = Record<string, z.infer<typeof DispatchReceiptSchema>>;
const isUncertain = (entry: RecordEntry) =>
  entry.action.status === 'confirming' || entry.action.status === 'accepted';

function projectAction(entry: RecordEntry): RemoteCommand {
  const { action, params, receipt } = entry;
  return {
    ...action,
    status: isUncertain(entry) ? 'pending' : (action.status as RemoteCommand['status']),
    ...(receipt?.executionId ? { executionId: receipt.executionId } : {}),
    ...(receipt?.error ? { errorMessage: receipt.error.message } : {}),
    ...(action.kind === 'respond' && typeof params.interactionId === 'string'
      ? { interactionId: params.interactionId }
      : {}),
  };
}

/** Forgets a start whose Session exists; that Session keeps an undelivered first send like any other. */
function handOff(start: StartEntry, records: RecordEntry[]) {
  return records.filter(
    (entry) =>
      entry.action.id !== start.createId &&
      !(entry.action.id === start.sendId && entry.action.status === 'applied'),
  );
}

function projectStart(
  { createId, sendId, dispatch: _dispatch, ...view }: StartEntry,
  records: RecordEntry[],
): RemoteStartOperation {
  const send = records.find((entry) => entry.action.id === sendId);
  const record = send ?? records.find((entry) => entry.action.id === createId);
  const errorMessage =
    view.errorMessage ??
    (record?.receipt?.error?.reason === view.error ? record?.receipt?.error?.message : undefined);
  const executionId = send?.receipt?.executionId;
  return {
    ...view,
    ...(executionId ? { executionId } : {}),
    ...(errorMessage ? { errorMessage } : {}),
  };
}

function projectDispatch({
  id,
  draftId,
  status,
  sessionId,
  executionId,
  error,
}: RemoteStartOperation) {
  return {
    id,
    draftId,
    status,
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(executionId !== undefined ? { executionId } : {}),
    ...(error !== undefined ? { error } : {}),
  };
}

/** The journal is unreleased state; a record this build cannot read is evidence of nothing. */
function readJournal(journal: RemoteAgentCommandJournal, binding: string) {
  const stored = journal.read(binding);
  if (stored === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    value = undefined;
  }
  const parsed = JournalSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  journal.remove(binding);
  return undefined;
}

export class RemoteAgentActions {
  private stopped = false;
  private records: RecordEntry[];
  private starts: StartEntry[];
  private startSnapshot: readonly RemoteStartOperation[];
  private dispatches: DispatchReceipts;
  private pendingDispatches = new Map<string, RemoteDispatchReceipt>();
  private readonly starting = new Map<string, Promise<RemoteStartOperation>>();
  private snapshot: readonly RemoteCommand[];
  private readonly listeners = new Set<(settledDispatch?: RemoteDispatchReceipt) => void>();
  private readonly running = new Map<string, Promise<void>>();
  constructor(
    private readonly binding: string,
    private readonly journal: RemoteAgentCommandJournal,
    private readonly request: Request,
    private readonly changed: () => void,
    private readonly upload?: (
      attachments: RemoteAttachment[],
      saved: SavedUpload[],
      save: (value: SavedUpload[]) => void,
      owner: { id: string; sessionId?: string; draftId?: string },
    ) => Promise<AgentUploadReference[]>,
  ) {
    const parsed = readJournal(journal, binding);
    this.records = parsed?.records ?? [];
    this.dispatches = parsed?.dispatches ?? {};
    this.starts = [];
    // After a restart no route is left to hand a created Session to.
    for (const start of parsed?.starts ?? []) {
      // Titled starts in the pre-receipt journal were desktop tool handoffs.
      if (start.dispatch || start.title) this.starts.push({ ...start, dispatch: true });
      else if (start.sessionId && start.status !== 'pending')
        this.records = handOff(start, this.records);
      else this.starts.push(start);
    }
    this.startSnapshot = this.starts.map((entry) => projectStart(entry, this.records));
    this.snapshot = this.records.map(projectAction);
    this.indexPendingDispatches();
    for (const start of this.starts)
      if (start.dispatch && start.status !== 'pending') this.updateStart(start);
  }
  stop() {
    this.stopped = true;
  }
  async drain() {
    await Promise.allSettled([...this.running.values(), ...this.starting.values()]);
  }
  get = () => this.snapshot;
  getStarts = () => this.startSnapshot;
  getDispatch = (draftId: string, operationId?: string): RemoteDispatchReceipt | undefined => {
    const receipt =
      this.pendingDispatches.get(draftId) ??
      (Object.hasOwn(this.dispatches, draftId) ? this.dispatches[draftId] : undefined);
    return receipt && (!operationId || receipt.id === operationId) ? receipt : undefined;
  };
  private indexPendingDispatches() {
    this.pendingDispatches = new Map(
      this.starts.flatMap((start) =>
        start.dispatch ? [[start.draftId, projectDispatch(start)]] : [],
      ),
    );
  }
  admittedAttachmentDrafts(): ReadonlySet<string> {
    return new Set([
      ...this.starts.flatMap((entry) =>
        entry.selectionId
          ? [entry.selectionId]
          : entry.attachmentDraft
            ? [entry.attachmentDraft.draftId]
            : [],
      ),
      ...this.records.flatMap((entry) => {
        if (typeof entry.params.selectionId === 'string') return [entry.params.selectionId];
        const parsed = attachmentDraftSubmissionSchema.safeParse(entry.params.attachmentDraft);
        return parsed.success ? [parsed.data.draftId] : [];
      }),
    ]);
  }
  subscribe = (listener: (settledDispatch?: RemoteDispatchReceipt) => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private commit(
    records: RecordEntry[],
    starts = this.starts,
    dispatches = this.dispatches,
    settledDispatch?: RemoteDispatchReceipt,
  ) {
    if (this.stopped) return;
    if (records.length || starts.length || Object.keys(dispatches).length)
      this.journal.write(this.binding, JSON.stringify({ version: 3, records, starts, dispatches }));
    else this.journal.remove(this.binding);
    this.records = records;
    this.starts = starts;
    this.dispatches = dispatches;
    this.startSnapshot = starts.map((entry) => projectStart(entry, records));
    this.indexPendingDispatches();
    this.snapshot = records.map(projectAction);
    for (const listener of this.listeners) listener(settledDispatch);
  }
  respond(target: Record<string, string>, input: InteractionResponse) {
    const response = interactionResponseSchema.parse(input);
    return this.create('respond', 'agent.interactions.respond', {
      ...target,
      ...(response.kind === 'approve' || (response.kind === 'deny' && !response.reason)
        ? { decision: response.kind }
        : { response }),
    });
  }

  async create(
    kind: RemoteCommand['kind'],
    method: string,
    params: Record<string, z.infer<typeof JsonValueSchema>>,
    text?: string,
    commandId = randomUUID(),
    attachments?: RemoteAttachment[],
  ): Promise<RemoteCommand> {
    if (this.stopped) throw new RemoteAgentError('CLOSED');
    // Keep pending work, open start records and each Session's one undelivered send; a new send
    // replaces it. A settled start's Session already owns its first send like any other.
    const owned = new Set(
      this.starts.flatMap((start) =>
        start.status === 'pending' || !start.sessionId ? [start.createId, start.sendId] : [],
      ),
    );
    const retained = this.records.filter(
      (entry) =>
        owned.has(entry.action.id) ||
        isUncertain(entry) ||
        (entry.action.kind === 'send' &&
          entry.action.status !== 'applied' &&
          !(kind === 'send' && entry.action.sessionId === params.sessionId)),
    );
    if (retained.length >= 200) throw new RemoteAgentError('ACTION_LIMIT');
    const action: RecordEntry['action'] = {
      id: commandId,
      kind,
      status: 'confirming',
      ...(typeof params.agentId === 'string' ? { agentId: params.agentId } : {}),
      ...(typeof params.sessionId === 'string' ? { sessionId: params.sessionId } : {}),
      ...(text ? { text } : {}),
      ...(attachments?.length ? { attachments } : {}),
    };
    const entry = RecordSchema.parse({
      action,
      method,
      params: { ...params, commandId: action.id },
    });
    this.commit([...retained, entry]);
    await this.run(action.id, false).catch(() => undefined);
    return this.snapshot.find((item) => item.id === action.id) ?? projectAction(entry);
  }
  async recover() {
    if (this.stopped) return;
    await Promise.allSettled([
      ...this.starts.flatMap((start) =>
        start.status === 'pending' ? [this.advanceStart(start.id)] : [],
      ),
      ...this.records.flatMap((entry) =>
        isUncertain(entry) ? [this.run(entry.action.id, true)] : [],
      ),
    ]);
  }
  pendingUploads() {
    return [
      ...this.starts
        .filter(
          (entry) =>
            entry.status === 'pending' &&
            entry.attachments?.length &&
            !entry.uploaded &&
            !entry.attachmentDraft &&
            !this.records.some((record) => record.action.id === entry.createId),
        )
        .map((entry) => ({
          id: entry.id,
          draftId: entry.draftId,
          sessionId: undefined,
          uploads: entry.uploads ?? [],
        })),
      ...this.records
        .filter(
          (entry) =>
            isUncertain(entry) &&
            entry.action.attachments?.length &&
            !entry.params.attachments &&
            !entry.params.attachmentDraft,
        )
        .map((entry) => ({
          id: entry.action.id,
          sessionId: entry.action.sessionId,
          draftId: undefined,
          uploads: entry.uploads ?? [],
        })),
    ];
  }
  cancelUpload(id: string): SavedUpload[] | undefined {
    const pending = this.pendingUploads().find((entry) => entry.id === id);
    if (!pending) return undefined;
    const start = this.starts.find((entry) => entry.id === id);
    if (start) this.updateStart({ ...start, status: 'rejected', error: 'UPLOAD_CANCELLED' });
    else
      this.commit(
        this.records.map((entry) =>
          entry.action.id === id
            ? {
                ...entry,
                action: { ...entry.action, status: 'rejected', error: 'UPLOAD_CANCELLED' },
              }
            : entry,
        ),
      );
    this.changed();
    return pending.uploads;
  }
  private assertUploading(id: string) {
    if (this.stopped) throw new RemoteAgentError('CLOSED');
    if (!this.pendingUploads().some((entry) => entry.id === id))
      throw new RemoteAgentError('UPLOAD_CANCELLED');
  }
  discard(id: string) {
    const start = this.starts.find((entry) => entry.id === id);
    if (start) {
      if (start.status === 'pending') return;
      this.commit(
        this.records.filter(
          (entry) => entry.action.id !== start.createId && entry.action.id !== start.sendId,
        ),
        this.starts.filter((entry) => entry.id !== id),
      );
      return;
    }
    // Uncertain actions must remain recoverable across page changes and process death.
    const entry = this.records.find((item) => item.action.id === id);
    if (!entry || isUncertain(entry)) return;
    this.commit(this.records.filter((item) => item !== entry));
  }
  release(id: string) {
    const start = this.starts.find((entry) => entry.id === id);
    if (!start?.sessionId || start.status === 'pending') return;
    this.commit(
      handOff(start, this.records),
      this.starts.filter((entry) => entry !== start),
    );
  }
  async start(
    { replaceStartId, ...input }: RemoteStartInput,
    prepared?: {
      sessionId: string;
      selectionId: string;
      uploaded: z.infer<typeof uploadReferencesSchema>;
    },
  ): Promise<RemoteStartOperation> {
    if (this.stopped) throw new RemoteAgentError('CLOSED');
    if (input.dispatch && Object.hasOwn(this.dispatches, input.draftId))
      return { ...input, ...this.dispatches[input.draftId]! };
    const own = this.starts.find((item) => item.draftId === input.draftId);
    if (own && own.dispatch !== input.dispatch) throw new RemoteAgentError('IDEMPOTENCY_CONFLICT');
    const previous = replaceStartId ? this.starts.find((item) => item.id === replaceStartId) : own;
    const replaced =
      previous &&
      !previous.dispatch &&
      !previous.sessionId &&
      (previous.status === 'rejected' || previous.status === 'interrupted')
        ? previous
        : undefined;
    if (replaceStartId && (input.dispatch || !replaced || (own && own !== replaced)))
      throw new RemoteAgentError('CONFLICT');
    let entry = own === replaced ? undefined : own;
    if (
      entry &&
      !entry.dispatch &&
      (entry.agentId !== input.agentId ||
        entry.model?.providerId !== input.model?.providerId ||
        entry.model?.modelId !== input.model?.modelId ||
        entry.effort?.controlId !== input.effort?.controlId ||
        entry.effort?.value !== input.effort?.value ||
        entry.effort?.modelId !== input.effort?.modelId ||
        entry.workspaceId !== input.workspaceId ||
        entry.workspace?.kind !== input.workspace?.kind ||
        (entry.workspace?.kind === 'registered' &&
          input.workspace?.kind === 'registered' &&
          entry.workspace.id !== input.workspace.id) ||
        (entry.title ?? undefined) !== (input.title ?? undefined) ||
        entry.text !== input.text ||
        JSON.stringify(entry.attachments ?? []) !== JSON.stringify(input.attachments ?? []))
    )
      throw new RemoteAgentError('IDEMPOTENCY_CONFLICT');
    if (!entry) {
      if (!replaced && this.starts.length >= 200) throw new RemoteAgentError('ACTION_LIMIT');
      // Validate text before either command is admitted. Both IDs survive a crash between steps.
      agentMethods['agent.messages.send'].params.parse({
        commandId: 'validation',
        sessionId: 'validation',
        expectedIdleRevision: '0',
        text: input.text,
        ...(input.attachments?.length
          ? { attachments: input.attachments.map((file) => ({ uploadId: file.fileEntryId })) }
          : {}),
      });
      StartSchema.parse({
        ...input,
        id: 'validation',
        createId: 'validation',
        sendId: 'validation',
        status: 'pending',
      });
      entry = {
        ...input,
        inputDraftId: replaceStartId ? replaced?.inputDraftId : input.draftId,
        ...prepared,
        id: randomUUID(),
        createId: randomUUID(),
        sendId: randomUUID(),
        status: 'pending',
      };
      this.commit(
        replaced
          ? this.records.filter(
              ({ action }) => action.id !== replaced.createId && action.id !== replaced.sendId,
            )
          : this.records,
        [...this.starts.filter((start) => start !== replaced), entry],
      );
    }
    // Observers may dismiss a finished start before this resolves, so return the settled view.
    const settled = await this.advanceStart(entry.id);
    if (!settled) throw new RemoteAgentError('CLOSED');
    return settled;
  }
  private advanceStart(id: string): Promise<RemoteStartOperation | undefined> {
    const active = this.starting.get(id);
    if (active) return active;
    const entry = this.starts.find((item) => item.id === id);
    if (!entry || entry.status !== 'pending' || this.stopped)
      return Promise.resolve(entry && projectStart(entry, this.records));
    const work = this.executeStart(entry).finally(() => this.starting.delete(id));
    this.starting.set(id, work);
    return work;
  }
  private updateStart(entry: StartEntry, records = this.records) {
    const view = projectStart(entry, records);
    if (entry.dispatch && entry.status !== 'pending') {
      const receipt = { ...projectDispatch(view), status: entry.status };
      // Keep the outcome and forget both commands in one journal write.
      this.commit(
        records.filter(({ action }) => action.id !== entry.createId && action.id !== entry.sendId),
        this.starts.filter(({ id }) => id !== entry.id),
        { ...this.dispatches, [entry.draftId]: receipt },
        receipt,
      );
      return view;
    }
    this.commit(
      records,
      this.starts.map((item) => (item.id === entry.id ? entry : item)),
    );
    return view;
  }
  private async startCommand(
    id: string,
    kind: 'create' | 'send',
    method: string,
    params: Record<string, z.infer<typeof JsonValueSchema>>,
    text?: string,
    attachments?: RemoteAttachment[],
  ) {
    if (this.stopped) throw new RemoteAgentError('CLOSED');
    if (this.records.some((entry) => entry.action.id === id)) await this.run(id, true);
    else await this.create(kind, method, params, text, id, attachments);
    return this.snapshot.find((entry) => entry.id === id)!;
  }
  private async executeStart(original: StartEntry): Promise<RemoteStartOperation> {
    let entry = original;
    let settled = projectStart(entry, this.records);
    try {
      if (
        entry.attachments?.length &&
        !entry.uploaded &&
        !entry.attachmentDraft &&
        !this.records.some((record) => record.action.id === entry.sendId)
      ) {
        if (!this.upload) throw new RemoteAgentError('UPGRADE_REQUIRED');
        this.assertUploading(entry.id);
        const uploaded = await this.upload(
          entry.attachments,
          entry.uploads ?? [],
          (uploads) => {
            this.assertUploading(entry.id);
            entry = { ...entry, uploads };
            this.updateStart(entry);
          },
          { id: entry.id, draftId: entry.draftId },
        );
        this.assertUploading(entry.id);
        entry = { ...entry, uploaded };
        this.updateStart(entry);
      }
      if (!entry.sessionId) {
        const created = await this.startCommand(entry.createId, 'create', 'agent.sessions.create', {
          agentId: entry.agentId,
          ...(entry.model ? { model: entry.model } : {}),
          ...(entry.effort
            ? {
                effort: {
                  value: entry.effort.value,
                  ...(entry.effort.controlId ? { controlId: entry.effort.controlId } : {}),
                  ...(entry.effort.modelId ? { modelId: entry.effort.modelId } : {}),
                },
              }
            : {}),
          ...(entry.title ? { title: entry.title } : {}),
          ...(entry.workspace?.kind === 'system'
            ? { workspace: entry.workspace }
            : { workspaceId: entry.workspace?.id ?? entry.workspaceId! }),
        });
        if (this.stopped) return settled;
        if (created.status !== 'applied') return this.finishStart(entry, created);
        if (!created.sessionId) throw new RemoteAgentError('PROTOCOL_ERROR');
        entry = { ...entry, sessionId: created.sessionId };
        settled = this.updateStart(entry);
      }
      const storedSend = this.records.find((record) => record.action.id === entry.sendId);
      let sent: RemoteCommand;
      if (storedSend) {
        await this.run(entry.sendId, true);
        sent = this.snapshot.find((action) => action.id === entry.sendId)!;
      } else {
        const result = agentMethods['agent.sessions.get'].result.parse(
          await this.request('agent.sessions.get', { sessionId: entry.sessionId }),
        );
        if (this.stopped) return settled;
        if (!result.session.idleRevision) throw new RemoteAgentError('CONFLICT');
        sent = await this.startCommand(
          entry.sendId,
          'send',
          'agent.messages.send',
          {
            sessionId: entry.sessionId!,
            text: entry.text,
            expectedIdleRevision: result.session.idleRevision,
            ...(entry.selectionId ? { selectionId: entry.selectionId } : {}),
            ...(entry.attachmentDraft
              ? { attachmentDraft: entry.attachmentDraft }
              : entry.uploaded
                ? { attachments: entry.uploaded }
                : {}),
          },
          entry.text,
          entry.attachments,
        );
      }
      if (!this.stopped) return this.finishStart(entry, sent, true);
    } catch (error) {
      if (!this.stopped) {
        logger.warn('Remote agent command failed', error as Error, {
          operation: 'remote_agent.command',
          phase: 'start',
          code: error instanceof RemoteAgentError ? error.code : undefined,
        });
      }
      const current = this.starts.find((value) => value.id === entry.id);
      if (!current || current.status !== 'pending') {
        const archived = entry.dispatch ? this.getDispatch(entry.draftId, entry.id) : undefined;
        return current ? projectStart(current, this.records) : { ...settled, ...archived };
      }
      if (
        error instanceof RemoteAgentError &&
        !error.retryable &&
        !['CLOSED', 'PROTOCOL_ERROR'].includes(error.code)
      ) {
        const status: StartEntry['status'] =
          error.code === 'COMMAND_INTERRUPTED' ? 'interrupted' : 'rejected';
        const failure = { error: error.code, errorMessage: error.detail };
        // The Session exists but its first send was never recorded; record it so the input stays
        // with that Session after the handoff.
        const unsent =
          !entry.dispatch &&
          entry.sessionId &&
          !this.records.some((record) => record.action.id === entry.sendId)
            ? [
                {
                  action: {
                    id: entry.sendId,
                    kind: 'send' as const,
                    sessionId: entry.sessionId,
                    text: entry.text,
                    attachments: entry.attachments,
                    status,
                    ...failure,
                  },
                  method: 'agent.messages.send',
                  params: { commandId: entry.sendId, sessionId: entry.sessionId, text: entry.text },
                },
              ]
            : [];
        settled = this.updateStart({ ...entry, status, ...failure }, [...this.records, ...unsent]);
      }
    }
    this.changed();
    return settled;
  }
  private finishStart(entry: StartEntry, command: RemoteCommand, sent = false) {
    const view = this.updateStart({
      ...entry,
      status:
        command.status === 'rejected' || command.status === 'interrupted'
          ? command.status
          : sent && command.status === 'applied'
            ? 'applied'
            : 'pending',
      ...(command.error ? { error: command.error, errorMessage: command.errorMessage } : {}),
    });
    this.changed();
    return view;
  }
  private run(id: string, recover: boolean): Promise<void> {
    if (this.stopped) return Promise.resolve();
    const existing = this.running.get(id);
    if (existing) return existing;
    const entry = this.records.find((item) => item.action.id === id);
    if (!entry || !isUncertain(entry)) return Promise.resolve();
    const work = this.execute(entry, recover).finally(() => this.running.delete(id));
    this.running.set(id, work);
    return work;
  }
  private async execute(entry: RecordEntry, recover: boolean) {
    let action: RecordEntry['action'] = {
      ...entry.action,
      status: 'confirming',
      error: undefined,
      errorMessage: undefined,
    };
    if (recover && entry.action.status !== 'confirming')
      this.commit(
        this.records.map((record) =>
          record.action.id === action.id ? { ...record, action } : record,
        ),
      );
    let storedReceipt: z.infer<typeof commandReceiptSchema> | undefined;
    try {
      let receipt: unknown;
      if (recover) {
        try {
          receipt = await this.request('agent.commands.get', { commandId: entry.action.id });
        } catch (error) {
          if (!(error instanceof RemoteAgentError) || error.code !== 'NOT_FOUND') {
            // A failed receipt lookup cannot settle a previously sent model/effort-bearing create.
            if (
              entry.method === 'agent.sessions.create' &&
              (entry.params.model || entry.params.effort)
            )
              return;
            throw error;
          }
        }
      }
      if (receipt === undefined) {
        if (
          entry.action.attachments?.length &&
          !entry.params.attachments &&
          !entry.params.attachmentDraft
        ) {
          if (!this.upload) throw new RemoteAgentError('UPGRADE_REQUIRED');
          this.assertUploading(action.id);
          const attachments = uploadReferencesSchema.parse(
            await this.upload(
              entry.action.attachments,
              entry.uploads ?? [],
              (uploads) => {
                this.assertUploading(action.id);
                entry = { ...entry, uploads };
                this.commit(
                  this.records.map((record) => (record.action.id === action.id ? entry : record)),
                );
              },
              { id: action.id, sessionId: entry.action.sessionId },
            ),
          );
          this.assertUploading(action.id);
          entry = { ...entry, params: { ...entry.params, attachments } };
          this.commit(
            this.records.map((record) => (record.action.id === action.id ? entry : record)),
          );
        }
        receipt = await this.request(entry.method, entry.params);
      }
      const parsed = commandReceiptSchema.parse(receipt);
      if (parsed.commandId !== entry.action.id || parsed.method !== entry.method)
        throw new RemoteAgentError('PROTOCOL_ERROR');
      storedReceipt = parsed;
      action = {
        ...action,
        status: parsed.status,
        ...(parsed.error ? { error: parsed.error.reason, errorMessage: parsed.error.message } : {}),
        ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
      };
    } catch (error) {
      if (!this.stopped) {
        logger.warn('Remote agent command failed', error as Error, {
          operation: 'remote_agent.command',
          phase: 'execute',
          code: error instanceof RemoteAgentError ? error.code : undefined,
        });
      }
      if (
        error instanceof RemoteAgentError &&
        !error.retryable &&
        !['CLOSED', 'PROTOCOL_ERROR'].includes(error.code)
      ) {
        action = {
          ...action,
          status: error.code === 'COMMAND_INTERRUPTED' ? 'interrupted' : 'rejected',
          error: error.code,
          errorMessage: error.detail,
        };
      }
      // Timeouts, malformed/lost replies and transport failures remain uncertain, never a fresh action.
    }
    this.commit(
      this.records.map((record) =>
        record.action.id === action.id && isUncertain(record)
          ? { ...record, action, ...(storedReceipt ? { receipt: storedReceipt } : {}) }
          : record,
      ),
    );
    this.changed();
  }
}
