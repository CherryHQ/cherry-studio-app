import { File } from 'expo-file-system';

import {
  citationIds,
  type CitationSource,
  collectScopedSourceUrlCitations,
} from '@/frontend/utils/messageCitations';
import { TEXT_REFERENCE_FIELD_NAMES, type TextReferenceField } from '@/shared/contracts/agent';
import type {
  RemoteAttachment,
  RemoteAgentSource,
  RemoteCommand,
  RemoteMessageView,
  RemoteModelSelection,
  RemoteSessionSnapshot,
  RemoteSessionView,
  RemoteWorkspaceSelection,
} from '@/shared/contracts/remoteAgent';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import { deepEqual } from '@/shared/utils/deepEqual';

import type {
  Availability,
  ConversationAction,
  ConversationInteractionResponse,
  ConversationMessage,
  ConversationRef,
  OperationOutcome,
  QueryScope,
  ResourceRead,
  ResourceValue,
} from '../contracts';
import {
  createConversationReferences,
  createConversationState,
  ConversationReadError,
} from '../conversationState';
import { readToolCitations } from '../readToolCitations';
import type {
  ConversationInput,
  HistoryCursor,
  HistoryPosition,
  HistoryVersion,
  HistoryWindow,
  OperationId,
  RemoteConversationSession,
  RemoteConversationSnapshot,
  RemoteFollowupActions,
  Submission,
} from './remoteContracts';
import {
  createRemoteMessageProjectionCache,
  pendingSubmission,
  remoteAvailability,
  remoteConversationFailure,
  remoteMessage,
  remoteTranscriptMessage,
  undeliveredMessage,
} from './remoteConversationViews';
import { retryOnVersionExpired } from './revisionRetry';

export const REMOTE_INPUT_POLICY = {
  attachments: false,
  pluginReferences: false,
  modelSelection: false,
  textLimit: { unit: 'utf16-units' as const, value: 32768 },
};
const REMOTE_TEXT_REFERENCE_POLICY = {
  pluginReferences: 'reject',
  skillReferences: 'allow',
  selectionReferences: 'reject',
  sshReferences: 'reject',
} as const satisfies Record<TextReferenceField, 'allow' | 'reject'>;

const REMOTE_UNSUPPORTED_TEXT_REFERENCE_FIELDS = TEXT_REFERENCE_FIELD_NAMES.filter(
  (field) => REMOTE_TEXT_REFERENCE_POLICY[field] === 'reject',
);

export function remoteInput(input: ConversationInput): {
  text: string;
  attachments?: RemoteAttachment[];
} {
  if (
    input.modelId !== undefined ||
    input.reasoningEffort !== undefined ||
    input.imageGeneration !== undefined ||
    input.parts.some(
      (part) =>
        'quotes' in part ||
        'quoteAuthor' in part ||
        (part.type !== 'text' && part.type !== 'file') ||
        (part.type === 'text' &&
          REMOTE_UNSUPPORTED_TEXT_REFERENCE_FIELDS.some((field) => Boolean(part[field]?.length))),
    )
  )
    throw new ConversationReadError({ code: 'unsupported', retry: 'revise-input' });
  const text = input.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
  const attachments = input.parts.flatMap((part): RemoteAttachment[] => {
    if (part.type !== 'file') return [];
    const id = FileEntryIdSchema.safeParse(part.fileEntryId);
    if (!id.success)
      throw new ConversationReadError({ code: 'unsupported', retry: 'revise-input' });
    return [{ fileEntryId: id.data, name: part.filename || 'file', mediaType: part.mediaType }];
  });
  if ((!text.trim() && !attachments.length) || text.length > 32768 || attachments.length > 8)
    throw new ConversationReadError({ code: 'invalid-input', retry: 'revise-input' });
  return { text, ...(attachments.length ? { attachments } : {}) };
}
function commandOutcome<T>(command: RemoteCommand, id: OperationId, value: T): OperationOutcome<T> {
  if (command.status === 'applied') return { state: 'applied', value };
  if (command.status === 'rejected')
    return {
      state: 'rejected',
      failure: remoteConversationFailure({ code: command.error, detail: command.errorMessage }),
      // Only a send stays recorded as the Session's undelivered message.
      ...(command.kind === 'send' ? { operationId: id } : {}),
    };
  if (command.status === 'interrupted') return { state: 'interrupted', operationId: id };
  return { state: 'pending', operationId: id };
}
export function createRemoteConversationSession(
  source: RemoteAgentSource,
  ref: ConversationRef,
  initial: RemoteSessionView,
  assertSource: () => void,
  onDispose: () => void,
  bootstrapVerified = false,
): RemoteConversationSession {
  const scope = source.scope as QueryScope;
  const refs = createConversationReferences(scope, ref.sessionId);
  const lifetime = new AbortController();
  let disposed = false;
  let latest: RemoteSessionSnapshot | undefined;
  let session = initial;
  let bootstrap = bootstrapVerified ? initial : undefined;
  let historyEpoch = source.peekSession(ref.sessionId)?.epoch;
  let historyReset = 0;
  let sourceStatus = source.getState().status;
  let observers = 0;
  let unobserve: (() => void) | undefined;
  const windows = new Set<() => void>();
  const pending = new Set<string>();
  let cachedPendingSend: { id: string; value: ReturnType<typeof pendingSubmission> } | undefined;
  let projectedFreshness: RemoteConversationSnapshot['freshness'];
  let projectedInteractions: RemoteConversationSnapshot['interactions'] = [];
  let projectedFailures: RemoteConversationSnapshot['failedInteractionResponses'];
  let projectedPreparation: RemoteConversationSnapshot['attachmentPreparation'];
  let projectedUpload: RemoteConversationSnapshot['upload'];
  let previousUpload: ReturnType<RemoteAgentSource['getState']>['upload'];
  let previousUndelivered:
    | {
        command: RemoteCommand;
        send: ConversationAction<ConversationInput, Submission>;
        message: RemoteConversationSnapshot['undelivered'];
      }
    | undefined;
  const assertCurrent = (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    assertSource();
    if (disposed || source.getState().status === 'retired')
      throw new ConversationReadError({ code: 'retired', retry: 'none' });
  };
  const read = async <T>(
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    try {
      assertCurrent(signal);
      const result = await work(AbortSignal.any([signal, lifetime.signal]));
      assertCurrent(signal);
      return result;
    } catch (error) {
      throw error instanceof ConversationReadError
        ? error
        : new ConversationReadError(remoteConversationFailure(error));
    }
  };
  const retryRead = async <T>(
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    const scoped = AbortSignal.any([signal, lifetime.signal]);
    try {
      assertCurrent(signal);
      return await retryOnVersionExpired(scoped, () => work(scoped));
    } catch (error) {
      if (disposed || source.getState().status === 'retired')
        throw new ConversationReadError({ code: 'retired', retry: 'none' });
      throw error instanceof ConversationReadError
        ? error
        : new ConversationReadError(remoteConversationFailure(error));
    }
  };
  const resource = (value: string): Extract<ResourceRead, { kind: 'deferred' }> => ({
    kind: 'deferred',
    key: refs.issue('resource', value),
    read: async (signal) => {
      const result = await read(signal, (signal) => source.readResource(value, signal));
      return result.kind === 'text' || result.kind === 'json'
        ? { ...result, complete: true }
        : result;
    },
  });
  // Unchanged messages keep their rows so the list re-renders only what moved. Live views keep
  // their identity until an event changes them; a history message is immutable per revision.
  const liveRows = new WeakMap<RemoteMessageView, ConversationMessage>();
  const historyRows = new Map<string, { version: string; row: ConversationMessage }>();
  const projection = createRemoteMessageProjectionCache();
  const project = (message: RemoteMessageView) => {
    let row = liveRows.get(message);
    if (!row) {
      row = remoteMessage(message, resource, projection);
      liveRows.set(message, row);
    }
    return row;
  };
  const projectHistory = (message: RemoteMessageView) => {
    const incomplete = message.parts.some(
      (part) => (part.kind === 'text' || part.kind === 'reasoning') && part.complete === false,
    );
    if (incomplete) {
      historyRows.delete(message.id);
      return remoteMessage(message, resource);
    }
    const cached = historyRows.get(message.id);
    if (cached?.version === message.version) return cached.row;
    const row = remoteMessage(message, resource);
    historyRows.set(message.id, { version: message.version, row });
    return row;
  };
  // A failed execution stays in every later snapshot; its row changes only with the execution.
  const terminalRows = new Map<string, { view: RemoteMessageView; row: ConversationMessage }>();
  const projectTerminal = (
    execution: RemoteSessionSnapshot['executions'][number] & { messageId: string },
  ) => {
    const view: RemoteMessageView = {
      id: execution.messageId,
      version: execution.history?.messageRevision ?? execution.id,
      role: 'assistant',
      parts: [],
      state:
        execution.state === 'failed'
          ? 'error'
          : execution.state === 'cancelled' || execution.state === 'interrupted'
            ? 'cancelled'
            : 'success',
      failure: execution.failure,
      persistenceFailure: execution.persistenceFailure,
    };
    const cached = terminalRows.get(execution.id);
    if (
      cached?.view.id === view.id &&
      cached.view.version === view.version &&
      cached.view.state === view.state &&
      cached.view.failure === view.failure &&
      cached.view.persistenceFailure === view.persistenceFailure
    )
      return cached.row;
    const row = remoteMessage(view, resource);
    terminalRows.set(execution.id, { view, row });
    return row;
  };
  const operationId = (id: string) => refs.issue<OperationId>('operation', id);
  function createActionProjector<Input, Output>() {
    const projected = new Map<
      string,
      {
        target: string | undefined;
        action: ConversationAction<Input, Output>;
      }
    >();
    return {
      retain: (keys: readonly string[]) => {
        for (const key of projected.keys()) {
          if (!keys.includes(key)) projected.delete(key);
        }
      },
      project: (
        key: string,
        target: string | undefined,
        run: (target: string, input: Input) => Promise<RemoteCommand>,
        value: Output,
        isBlocked?: () => boolean,
      ): ConversationAction<Input, Output> => {
        const sourceAvailability = remoteAvailability(source.getState(), disposed);
        const availability: Availability =
          sourceAvailability.state === 'disabled'
            ? sourceAvailability
            : pending.has(key) || isBlocked?.()
              ? { state: 'disabled', reason: 'busy' }
              : !latest?.current
                ? { state: 'disabled', reason: 'synchronizing' }
                : !target
                  ? { state: 'disabled', reason: 'busy' }
                  : sourceAvailability;
        const previous = projected.get(key);
        if (
          previous &&
          previous.target === target &&
          deepEqual(previous.action.availability, availability)
        ) {
          return previous.action;
        }

        const action: ConversationAction<Input, Output> = {
          availability,
          execute: async (input) => {
            try {
              assertCurrent();
              if (pending.has(key) || isBlocked?.() || !target || !latest?.current)
                return { state: 'rejected', failure: { code: 'conflict', retry: 'read-again' } };
              pending.add(key);
              publish();
              const command = await run(target, input);
              return commandOutcome(command, operationId(command.id), value);
            } catch (error) {
              return {
                state: 'rejected',
                failure:
                  error instanceof ConversationReadError
                    ? error.failure
                    : remoteConversationFailure(error),
              };
            } finally {
              pending.delete(key);
              if (!disposed) publish();
            }
          },
        };
        projected.set(key, { target, action });
        return action;
      },
    };
  }
  // Each action key binds a fixed command and result for the lifetime of this session.
  // A changed target or availability replaces the published action.
  const sendAction = createActionProjector<ConversationInput, Submission>();
  const respondAction = createActionProjector<ConversationInteractionResponse, void>();
  const cancelAction = createActionProjector<void, void>();
  function createControlActionProjector<Input>() {
    let cached: {
      enabled: boolean;
      availability: Availability;
      action: ConversationAction<Input, void>;
    } | null = null;
    return (
      key: string,
      supported: boolean,
      requiresIdle: boolean,
      run: (input: Input) => Promise<RemoteSessionView>,
      isBusy: boolean,
    ): ConversationAction<Input, void> | undefined => {
      if (!supported) {
        cached = null;
        return undefined;
      }
      const sourceAvailability = remoteAvailability(source.getState(), disposed);
      const availability: Availability =
        sourceAvailability.state === 'disabled'
          ? sourceAvailability
          : pending.has(key) || (requiresIdle && isBusy)
            ? { state: 'disabled', reason: 'busy' }
            : !latest?.current && requiresIdle
              ? { state: 'disabled', reason: 'synchronizing' }
              : sourceAvailability;
      if (cached && cached.enabled === supported && deepEqual(cached.availability, availability)) {
        return cached.action;
      }
      const action: ConversationAction<Input, void> = {
        availability,
        execute: async (input) => {
          try {
            assertCurrent();
            if (pending.has(key) || (requiresIdle && (isBusy || !latest?.current))) {
              return { state: 'rejected', failure: { code: 'conflict', retry: 'read-again' } };
            }
            pending.add(key);
            publish();
            const updated = await run(input);
            if (!disposed) {
              session = updated;
              publish();
            }
            return { state: 'applied', value: undefined };
          } catch (error) {
            return {
              state: 'rejected',
              failure:
                error instanceof ConversationReadError
                  ? error.failure
                  : remoteConversationFailure(error),
            };
          } finally {
            pending.delete(key);
            if (!disposed) publish();
          }
        },
      };
      cached = { enabled: supported, availability, action };
      return action;
    };
  }
  const setModelAction = createControlActionProjector<RemoteModelSelection | null>();
  const setEffortAction = createControlActionProjector<{
    controlId: string;
    value: string;
    modelId?: string;
  }>();
  const setConfigOptionAction = createControlActionProjector<{
    configId: string;
    value: string | boolean;
    confirmedRisk?: boolean;
  }>();
  const prepareControlsAction = createControlActionProjector<void>();
  const setWorkspaceAction = createControlActionProjector<RemoteWorkspaceSelection>();
  function createVoidActionProjector<Input>() {
    let cached: {
      availability: Availability;
      action: ConversationAction<Input, void>;
    } | null = null;
    return (
      key: string,
      supported: boolean,
      run: (input: Input) => Promise<void>,
    ): ConversationAction<Input, void> | undefined => {
      if (!supported) {
        cached = null;
        return undefined;
      }
      const sourceAvailability = remoteAvailability(source.getState(), disposed);
      const availability: Availability =
        sourceAvailability.state === 'disabled'
          ? sourceAvailability
          : pending.has(key)
            ? { state: 'disabled', reason: 'busy' }
            : sourceAvailability;
      if (cached && deepEqual(cached.availability, availability)) return cached.action;
      const action: ConversationAction<Input, void> = {
        availability,
        execute: async (input) => {
          try {
            assertCurrent();
            if (pending.has(key)) {
              return { state: 'rejected', failure: { code: 'conflict', retry: 'read-again' } };
            }
            pending.add(key);
            publish();
            await run(input);
            return { state: 'applied', value: undefined };
          } catch (error) {
            return {
              state: 'rejected',
              failure:
                error instanceof ConversationReadError
                  ? error.failure
                  : remoteConversationFailure(error),
            };
          } finally {
            pending.delete(key);
            if (!disposed) publish();
          }
        },
      };
      cached = { availability, action };
      return action;
    };
  }
  const enqueueFollowupAction = createVoidActionProjector<
    ConversationInput & { mode?: 'queue' | 'steer'; expectedExecutionId?: string }
  >();
  const steerFollowupAction = createVoidActionProjector<{
    followupId: string;
    expectedRevision: string;
    expectedExecutionId: string;
  }>();
  const editFollowupAction = createVoidActionProjector<{
    followupId: string;
    expectedRevision: string;
    text: string;
    retainAttachmentIds?: readonly string[];
  }>();
  const reorderFollowupsAction = createVoidActionProjector<{
    expectedOrder: readonly string[];
    order: readonly string[];
  }>();
  const withdrawFollowupAction = createVoidActionProjector<{
    followupId: string;
    expectedRevision?: string;
  }>();
  const setFollowupsPausedAction = createVoidActionProjector<{
    paused: boolean;
    expectedQueueRevision?: string;
  }>();
  let cachedFollowupActions: RemoteFollowupActions | undefined;
  const canCancelExecution = (execution: RemoteSessionSnapshot['executions'][number]) =>
    execution.state === 'running' ||
    execution.state === 'awaiting-approval' ||
    execution.state === 'finalizing';
  function snapshot(): RemoteConversationSnapshot {
    const sourceState = source.getState();
    const commands = source.getCommands();
    const latestSend = commands.findLast(
      (command) => command.kind === 'send' && command.sessionId === ref.sessionId,
    );
    const isSendQueued = () =>
      source
        .getCommands()
        .some(
          (command) =>
            command.kind === 'send' &&
            command.sessionId === ref.sessionId &&
            command.status === 'pending',
        );
    const send = sendAction.project(
      'send',
      latest?.sendTarget,
      (target, input) => {
        const value = remoteInput(input);
        return source.send(target, value.text, value.attachments);
      },
      { conversation: ref },
      isSendQueued,
    );
    const failedInteractionResponses: Record<string, OperationId> = {};
    const respondKeys: string[] = [];
    const interactions =
      latest?.interactions.map((interaction, index) => {
        const respondKey = `respond:${interaction.id}`;
        if (interaction.state === 'pending') respondKeys.push(respondKey);
        const latestRespond = commands.findLast(
          (command) =>
            command.kind === 'respond' &&
            command.sessionId === ref.sessionId &&
            command.interactionId === interaction.id,
        );
        if (
          interaction.state === 'pending' &&
          latestRespond &&
          (latestRespond.status === 'rejected' || latestRespond.status === 'interrupted')
        ) {
          failedInteractionResponses[interaction.id] = operationId(latestRespond.id);
        }
        const isRespondQueued = () => {
          const current = source
            .getCommands()
            .findLast(
              (command) =>
                command.kind === 'respond' &&
                command.sessionId === ref.sessionId &&
                command.interactionId === interaction.id,
            );
          return current?.status === 'pending' || current?.status === 'applied';
        };
        const input = resource(interaction.input);
        const previous = projectedInteractions[index];
        const next: RemoteConversationSnapshot['interactions'][number] = {
          id: interaction.id,
          ...(interaction.executionId ? { execution: interaction.executionId } : {}),
          kind: interaction.kind ?? 'decision',
          title: interaction.title,
          toolName: interaction.toolName,
          hasForm: interaction.hasForm,
          state: interaction.state,
          input:
            previous?.input.kind === 'deferred' && previous.input.key === input.key
              ? previous.input
              : input,
          ...(interaction.state === 'pending'
            ? {
                respond: respondAction.project(
                  respondKey,
                  interaction.respondTarget,
                  (target, decision) => {
                    if (decision.kind === 'user-answer')
                      throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
                    return source.respond(target, decision);
                  },
                  undefined,
                  isRespondQueued,
                ),
              }
            : {}),
        };
        return previous && deepEqual(previous, next) ? previous : next;
      }) ?? [];
    respondAction.retain(respondKeys);
    if (
      projectedInteractions.length !== interactions.length ||
      interactions.some((item, index) => item !== projectedInteractions[index])
    )
      projectedInteractions = interactions;
    const failures = Object.keys(failedInteractionResponses).length
      ? failedInteractionResponses
      : undefined;
    if (!deepEqual(projectedFailures, failures)) projectedFailures = failures;
    if (latestSend?.status === 'pending') {
      if (cachedPendingSend?.id !== latestSend.id) {
        cachedPendingSend = {
          id: latestSend.id,
          value: pendingSubmission(latestSend, operationId(latestSend.id)),
        };
      }
    } else {
      cachedPendingSend = undefined;
    }
    const pendingSend = cachedPendingSend?.value;
    const freshness: RemoteConversationSnapshot['freshness'] =
      disposed || sourceState.status === 'retired'
        ? { state: 'retired' }
        : latest?.current && sourceState.status === 'ready'
          ? { state: 'current' }
          : latest || source.peekSession(ref.sessionId)?.history
            ? {
                state: 'cached',
                reason:
                  sourceState.status === 'offline' || sourceState.status === 'suspended'
                    ? sourceState.status
                    : 'refreshing',
              }
            : { state: 'loading' };
    if (!deepEqual(projectedFreshness, freshness)) projectedFreshness = freshness;
    cancelAction.retain(
      latest?.executions.filter(canCancelExecution).map((execution) => `cancel:${execution.id}`) ??
        [],
    );
    if (sourceState.preupload && source.stageAttachments) {
      const draft = sourceState.attachmentDrafts?.find(
        (draft) => draft.key === `session:${ref.sessionId}`,
      );
      if (!projectedPreparation || !deepEqual(projectedPreparation.draft, draft)) {
        projectedPreparation = {
          draft,
          stage: (files) =>
            source.stageAttachments!(
              `session:${ref.sessionId}`,
              { sessionId: ref.sessionId },
              files,
            ),
        };
      }
    } else {
      projectedPreparation = undefined;
    }
    const upload = sourceState.upload?.sessionId === ref.sessionId ? sourceState.upload : undefined;
    if (!deepEqual(previousUpload, upload)) {
      previousUpload = upload;
      projectedUpload = upload && { ...upload, cancel: () => source.cancelUpload?.(upload.id) };
    }
    if (latestSend && (latestSend.status === 'rejected' || latestSend.status === 'interrupted')) {
      if (
        previousUndelivered?.send !== send ||
        !deepEqual(previousUndelivered.command, latestSend)
      ) {
        previousUndelivered = {
          command: latestSend,
          send,
          message: undeliveredMessage(latestSend, operationId(latestSend.id), send, () => {
            assertCurrent();
            source.discard(latestSend.id);
          }),
        };
      }
    } else {
      previousUndelivered = undefined;
    }
    const hasActiveExecution = Boolean(latest?.executions.some(canCancelExecution));
    const supportsControls =
      sourceState.agentControls !== false &&
      (sourceState.agentControls === true || Boolean(session.controls));
    const setModel = setModelAction(
      'control:setModel',
      supportsControls && Boolean(source.setSessionModel),
      true,
      (model) => source.setSessionModel!(ref.sessionId, model),
      hasActiveExecution || isSendQueued(),
    );
    const setEffort = setEffortAction(
      'control:setEffort',
      supportsControls && Boolean(source.setSessionEffort),
      true,
      (input) => source.setSessionEffort!({ sessionId: ref.sessionId, ...input }),
      hasActiveExecution || isSendQueued(),
    );
    const setConfigOption = setConfigOptionAction(
      'control:setConfigOption',
      supportsControls && Boolean(source.setSessionConfigOption),
      true,
      (input) => source.setSessionConfigOption!({ sessionId: ref.sessionId, ...input }),
      hasActiveExecution || isSendQueued(),
    );
    const prepareControls = prepareControlsAction(
      'control:prepareControls',
      supportsControls && Boolean(source.prepareSessionControls),
      false,
      () => source.prepareSessionControls!(ref.sessionId, lifetime.signal),
      false,
    );
    const setWorkspace = setWorkspaceAction(
      'control:setWorkspace',
      sourceState.sessionManagement !== false && Boolean(source.setSessionWorkspace),
      true,
      (workspace) => source.setSessionWorkspace!(ref.sessionId, workspace),
      hasActiveExecution || isSendQueued(),
    );
    const supportsFollowups =
      sourceState.followups !== false &&
      (sourceState.followups === true || Boolean(session.followups)) &&
      Boolean(
        source.enqueueFollowup &&
        source.steerFollowup &&
        source.editFollowup &&
        source.reorderFollowups &&
        source.withdrawFollowup &&
        source.setFollowupsPaused,
      );
    const enqueueFollowup = enqueueFollowupAction(
      'followup:enqueue',
      supportsFollowups,
      ({ mode, expectedExecutionId, ...input }) => {
        const prepared = remoteInput(input);
        return source.enqueueFollowup!({
          sessionId: ref.sessionId,
          text: prepared.text,
          ...(prepared.attachments ? { attachments: prepared.attachments } : {}),
          ...(mode ? { mode } : {}),
          ...(expectedExecutionId ? { expectedExecutionId } : {}),
        });
      },
    );
    const steerFollowup = steerFollowupAction('followup:steer', supportsFollowups, (input) =>
      source.steerFollowup!({ sessionId: ref.sessionId, ...input }),
    );
    const editFollowup = editFollowupAction('followup:edit', supportsFollowups, (input) =>
      source.editFollowup!({ sessionId: ref.sessionId, ...input }),
    );
    const reorderFollowups = reorderFollowupsAction(
      'followup:reorder',
      supportsFollowups,
      (input) => source.reorderFollowups!({ sessionId: ref.sessionId, ...input }),
    );
    const withdrawFollowup = withdrawFollowupAction(
      'followup:withdraw',
      supportsFollowups,
      (input) => source.withdrawFollowup!({ sessionId: ref.sessionId, ...input }),
    );
    const setFollowupsPaused = setFollowupsPausedAction(
      'followup:setPaused',
      supportsFollowups,
      (input) => source.setFollowupsPaused!({ sessionId: ref.sessionId, ...input }),
    );
    const nextFollowups: RemoteFollowupActions | undefined =
      enqueueFollowup &&
      steerFollowup &&
      editFollowup &&
      reorderFollowups &&
      withdrawFollowup &&
      setFollowupsPaused
        ? {
            enqueue: enqueueFollowup,
            steer: steerFollowup,
            edit: editFollowup,
            reorder: reorderFollowups,
            withdraw: withdrawFollowup,
            setPaused: setFollowupsPaused,
          }
        : undefined;
    if (!deepEqual(cachedFollowupActions, nextFollowups)) cachedFollowupActions = nextFollowups;
    return {
      title: session.title,
      agentId: session.agentId,
      workspaceId: session.workspaceId,
      workspaceKind: session.workspaceKind,
      agentControls: supportsControls,
      ...(session.controls ? { controls: session.controls } : {}),
      ...(session.followups ? { followups: session.followups } : {}),
      freshness: projectedFreshness,
      historyVersion: refs.issue<HistoryVersion>(
        'history',
        historyReset ? `${session.historyVersion}:${historyReset}` : session.historyVersion,
      ),
      liveMessages: latest?.messages.map(project) ?? [],
      executions:
        latest?.executions.map((execution) => ({
          id: execution.id,
          state: execution.state,
          failure: execution.failure,
          persistenceFailure: execution.persistenceFailure,
          ...(execution.messageId && (execution.failure || execution.persistenceFailure)
            ? {
                terminal: {
                  message: projectTerminal({ ...execution, messageId: execution.messageId }),
                  durable: execution.durable === true,
                  historyReady:
                    !!execution.history &&
                    BigInt(session.historyVersion) >= BigInt(execution.history.historyRevision),
                },
              }
            : {}),
          ...(canCancelExecution(execution)
            ? {
                cancel: cancelAction.project(
                  `cancel:${execution.id}`,
                  execution.cancelTarget,
                  (target) => source.cancel(target),
                  undefined,
                ),
              }
            : {}),
        })) ?? [],
      interactions: projectedInteractions,
      actions: {
        inputPolicy: {
          ...REMOTE_INPUT_POLICY,
          attachments: sourceState.attachments === true,
        },
        send,
        ...(setModel ? { setModel } : {}),
        ...(setEffort ? { setEffort } : {}),
        ...(setConfigOption ? { setConfigOption } : {}),
        ...(prepareControls ? { prepareControls } : {}),
        ...(setWorkspace ? { setWorkspace } : {}),
        ...(cachedFollowupActions ? { followups: cachedFollowupActions } : {}),
      },
      attachmentPreparation: projectedPreparation,
      upload: projectedUpload,
      ...(pendingSend ? { pendingSubmission: pendingSend } : {}),
      ...(projectedFailures ? { failedInteractionResponses: projectedFailures } : {}),
      undelivered: previousUndelivered?.message,
    };
  }
  const state = createConversationState(snapshot());
  function publish() {
    state.set(snapshot());
  }
  const unstate = source.subscribeState(() => {
    const status = source.getState().status;
    if (status === 'ready' && sourceStatus !== 'ready') {
      // Reopen failed or interrupted history reads even when the desktop epoch/revision is unchanged.
      historyReset++;
      bootstrap = undefined;
    }
    sourceStatus = status;
    if (status === 'retired') lifetime.abort();
    publish();
  });
  const unoperations = source.subscribeOperations(publish);
  const historyRoot = (version: string): HistoryPosition => ({
    revision: refs.issue<HistoryVersion>('history', version, String(historyReset)),
  });
  const readHistoryHead = (signal: AbortSignal) =>
    read(signal, (signal) => source.readSession(ref.sessionId, signal));

  async function openHistoryWindow(
    start: HistoryPosition,
    signal: AbortSignal,
  ): Promise<HistoryWindow> {
    assertCurrent(signal);
    const { id: version } = refs.resolve(start.revision, 'history');
    const controller = new AbortController();
    const cursors = createConversationReferences(scope, `${ref.sessionId}:${start.revision}`);
    const positions = new Map<HistoryCursor, HistoryPosition>();
    const issue = (position: HistoryPosition) => {
      const cursor = cursors.issue<HistoryCursor>('page', JSON.stringify([position.cursor]));
      if (!positions.has(cursor)) positions.set(cursor, position);
      return cursor;
    };
    const dispose = () => {
      controller.abort();
      positions.clear();
      windows.delete(dispose);
    };
    const page = async (position: HistoryPosition, signal: AbortSignal) => {
      const value = await read(AbortSignal.any([signal, controller.signal]), (signal) =>
        source.history(ref.sessionId, version, position.cursor, signal),
      );
      return {
        items: value.items.toReversed().map(projectHistory),
        older:
          value.next && value.next !== position.cursor
            ? issue({ revision: start.revision, cursor: value.next, newer: position })
            : undefined,
        newer: position.newer ? issue(position.newer) : undefined,
      };
    };
    windows.add(dispose);
    issue(start);
    try {
      return {
        scope,
        version: start.revision,
        initial: await page(start, signal),
        read(cursor, signal) {
          if (controller.signal.aborted)
            return Promise.reject(new ConversationReadError({ code: 'cancelled', retry: 'none' }));
          cursors.resolve(cursor, 'page');
          const position = positions.get(cursor);
          if (!position) throw new ConversationReadError({ code: 'invalid-input', retry: 'none' });
          return page(position, signal);
        },
        dispose,
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  async function readEarlierCitations(
    historyVersion: string,
    messageId: string,
    ids: readonly string[],
    signal: AbortSignal,
    isStreaming = false,
  ): Promise<CitationSource[]> {
    const missing = new Set(ids);
    const found: CitationSource[] = [];
    // A streaming message is beyond persisted history. Otherwise skip every later row.
    let before = isStreaming;
    let cursor: string | undefined;
    const visited = new Set<string>();
    do {
      const page = await source.history(ref.sessionId, historyVersion, cursor, signal);
      for (const message of page.items) {
        if (message.id === messageId) {
          before = true;
          continue;
        }
        if (!before) continue;
        const projected = projectHistory(message);
        for (const source of collectScopedSourceUrlCitations(projected.display.data.parts ?? [])) {
          if (missing.delete(source.id)) found.push(source);
        }
        if (!missing.size) return found;
        for (const tool of projected.tools ?? []) {
          for (const source of await readToolCitations(tool, signal)) {
            if (missing.delete(source.id)) found.push(source);
          }
          if (!missing.size) return found;
        }
      }
      cursor = page.next;
      if (cursor && visited.has(cursor))
        throw new ConversationReadError({ code: 'internal', retry: 'none' });
      if (cursor) visited.add(cursor);
    } while (cursor && missing.size);
    return found;
  }

  const handle: RemoteConversationSession = {
    readingAidScope: JSON.stringify([source.draftScope, ref.sessionId]),
    ref,
    scope,
    state,
    activate: () => {
      assertCurrent();
      if (++observers === 1)
        unobserve = source.observe(ref.sessionId, (value) => {
          if (disposed) return;
          if (value.historyEpoch !== undefined) {
            if (historyEpoch !== undefined && historyEpoch !== value.historyEpoch) {
              historyReset++;
              bootstrap = undefined;
            }
            historyEpoch = value.historyEpoch;
          }
          if (value.session.historyVersion !== session.historyVersion) bootstrap = undefined;
          latest = value;
          session = value.session;
          publish();
        });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--observers === 0) {
          unobserve?.();
          unobserve = undefined;
        }
      };
    },
    refresh: async (signal) => {
      session = await read(signal, (signal) => source.readSession(ref.sessionId, signal));
      publish();
    },
    history: {
      readCitations: (messageId, ids, signal) =>
        read(signal, async (signal) => {
          const fixed = await source.readSession(ref.sessionId, signal);
          const isStreaming = latest?.messages.some(
            (message) => message.id === messageId && message.state === 'streaming',
          );
          return readEarlierCitations(fixed.historyVersion, messageId, ids, signal, isStreaming);
        }),
      peekLatest: () => {
        assertCurrent();
        const preview = source.peekSession(ref.sessionId)?.history;
        return preview
          ? {
              items: preview.items.toReversed().map(projectHistory),
              version: refs.issue<HistoryVersion>('history', preview.version),
              readAt: preview.readAt,
              hasOlderMessages: preview.hasOlderMessages,
              complete: preview.complete,
            }
          : undefined;
      },
      subscribePreview: (listener) => source.subscribeReads(ref.sessionId, listener),
      readTurns: async (cursor, signal) => {
        const readTurnsPage = async (position: HistoryPosition, readSignal: AbortSignal) => {
          const { id: version, version: epoch } = refs.resolve(position.revision, 'history');
          if (epoch !== String(historyReset))
            throw new ConversationReadError({ code: 'conflict', retry: 'read-again' });
          const page = await read(readSignal, (innerSignal) =>
            source.historyIndex(ref.sessionId, version, position.cursor, innerSignal, true),
          );
          if (page.next && page.next === position.cursor)
            throw new ConversationReadError({ code: 'internal', retry: 'none' });
          return {
            items: page.items.flatMap(({ id, role, preview, scheduledTask }) =>
              role === 'user'
                ? [
                    {
                      id,
                      preview: preview ?? '',
                      ...(scheduledTask ? { scheduledTask } : {}),
                      position,
                    },
                  ]
                : [],
            ),
            ...(page.userTurnCount === undefined ? {} : { totalCount: page.userTurnCount }),
            next: page.next
              ? { revision: position.revision, cursor: page.next, newer: position }
              : undefined,
          };
        };
        if (cursor) return readTurnsPage(cursor, signal);
        return retryRead(signal, async (readSignal) =>
          readTurnsPage(
            historyRoot((await readHistoryHead(readSignal)).historyVersion),
            readSignal,
          ),
        );
      },
      openLatest: (signal) =>
        retryRead(signal, async (readSignal) => {
          const verified = bootstrap;
          bootstrap = undefined;
          const fixed = verified ?? (await readHistoryHead(readSignal));
          return openHistoryWindow(historyRoot(fixed.historyVersion), readSignal);
        }),
      openAround: (message, signal, hint) => {
        const { id } = refs.resolve(message, 'message');
        return retryRead(signal, async (readSignal) => {
          const fixed = await readHistoryHead(readSignal);
          const root = historyRoot(fixed.historyVersion);
          let position = root;
          if (hint?.revision === root.revision) {
            position = hint;
          } else {
            // A directory cursor belongs to one revision. Recover a stale location using IDs
            // alone, then load the target page's bodies only once.
            const visited = new Set<string>();
            while (true) {
              const index = await read(readSignal, (innerSignal) =>
                source.historyIndex(
                  ref.sessionId,
                  fixed.historyVersion,
                  position.cursor,
                  innerSignal,
                ),
              );
              if (index.items.some((item) => item.id === id)) break;
              if (!index.next)
                throw new ConversationReadError({ code: 'not-found', retry: 'read-again' });
              if (visited.has(index.next))
                throw new ConversationReadError({ code: 'internal', retry: 'none' });
              visited.add(index.next);
              position = { revision: root.revision, cursor: index.next, newer: position };
            }
          }
          const window = await openHistoryWindow(position, readSignal);
          if (!window.initial.items.some((item) => item.display.id === id)) {
            window.dispose();
            throw new ConversationReadError({ code: 'not-found', retry: 'read-again' });
          }
          return window;
        });
      },
      prepareSelection: async (messageIds, signal) => {
        const ids = new Set(messageIds);
        if (!ids.size || ids.size !== messageIds.length || ids.size > 128)
          throw new ConversationReadError({ code: 'invalid-input', retry: 'revise-input' });
        const fixed = await read(signal, (signal) => source.readSession(ref.sessionId, signal));
        const selected = [];
        let cursor: string | undefined;
        const visited = new Set<string>();
        do {
          const page = await read(signal, (signal) =>
            source.history(ref.sessionId, fixed.historyVersion, cursor, signal),
          );
          selected.push(...page.items.filter((message) => ids.has(message.id)));
          cursor = page.next;
          if (cursor && visited.has(cursor))
            throw new ConversationReadError({ code: 'internal', retry: 'none' });
          if (cursor) visited.add(cursor);
        } while (cursor && selected.length < ids.size);
        if (
          selected.length !== ids.size ||
          selected.some((message) => message.state === 'streaming' || message.role === 'system')
        )
          throw new ConversationReadError({ code: 'conflict', retry: 'read-again' });
        const messages = [];
        for (const message of selected.toReversed()) {
          const transcript = remoteTranscriptMessage(message);
          const row = projectHistory(message);
          const ids = citationIds(row.display.data.parts ?? []);
          const sources: CitationSource[] = [];
          if (ids.length) {
            for (const tool of row.tools ?? []) {
              sources.push(...(await readToolCitations(tool, signal)));
            }
            const known = new Set([
              ...sources.map((source) => source.id),
              ...message.parts.flatMap((part) =>
                part.kind === 'presentation' && part.part.type === 'source-url'
                  ? [part.part.sourceId]
                  : [],
              ),
            ]);
            const missing = ids.filter((id) => !known.has(id));
            if (missing.length) {
              // Selected rows may skip a newer source with the same ID.
              const earlier = await read(signal, (signal) =>
                readEarlierCitations(fixed.historyVersion, message.id, missing, signal),
              );
              sources.push(...earlier);
            }
          }
          transcript.citationSources = sources;
          for (const part of transcript.parts) {
            if (part.type !== 'prepared-file' || !part.mediaType.toLowerCase().startsWith('image/'))
              continue;
            const attachment = row.attachments?.find((item) => item.key === part.id);
            if (!attachment?.resource) continue;
            let value: ResourceValue;
            try {
              value =
                attachment.resource.kind === 'inline'
                  ? attachment.resource.value
                  : await attachment.resource.read(signal);
            } catch (error) {
              if (
                error instanceof ConversationReadError &&
                error.failure.code === 'resource-unavailable'
              )
                // Metadata-only or evicted remote images leave `base64` unset so export renders a placeholder.
                continue;
              throw error;
            }
            if (value.kind !== 'file') continue;
            part.base64 = await new File(value.uri).base64();
            signal.throwIfAborted();
          }
          messages.push(transcript);
        }
        // Revalidate after preparing all source bytes; no export format retains a desktop reader.
        const current = await read(signal, (signal) => source.readSession(ref.sessionId, signal));
        if (current.historyVersion !== fixed.historyVersion)
          throw new ConversationReadError({ code: 'version-expired', retry: 'read-again' });
        return {
          title: fixed.title,
          messages,
        };
      },
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      onDispose();
      lifetime.abort();
      unobserve?.();
      unstate();
      unoperations();
      for (const dispose of windows) dispose();
      publish();
    },
  };
  return handle;
}
