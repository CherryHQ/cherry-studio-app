import type {
  RemoteAgentSource,
  RemoteAttachment,
  RemoteModelSelection,
  RemoteStartOperation,
  RemoteWorkspaceSelection,
} from '@/shared/contracts/remoteAgent';

import type {
  AgentRef,
  CatalogCursor,
  ConversationAction,
  ConversationListStatus,
  OperationOutcome,
  QueryScope,
  Readable,
  WorkspaceRef,
} from '../contracts';
import {
  createConversationReferences,
  createConversationState,
  ConversationReadError,
} from '../conversationState';
import {
  createRemoteConversationSession,
  REMOTE_INPUT_POLICY,
  remoteInput,
} from './createRemoteConversationSession';
import type {
  ConversationDraft,
  ConversationInput,
  DraftId,
  OperationId,
  RemoteConversationSource,
  Submission,
} from './remoteContracts';
import {
  pendingSubmission,
  remoteAvailability,
  remoteConversationFailure,
  undeliveredMessage,
} from './remoteConversationViews';

const isUndelivered = (start: RemoteStartOperation) =>
  (start.status === 'rejected' || start.status === 'interrupted') && !start.sessionId;

function modelParam(model?: RemoteModelSelection) {
  return model ? { model: { providerId: model.providerId, modelId: model.modelId } } : {};
}

export function createRemoteConversationSource(
  connectionId: string,
  remote: RemoteAgentSource,
): RemoteConversationSource {
  const ref = { kind: 'desktop' as const, connectionId };
  const scope = remote.scope as QueryScope;
  const refs = createConversationReferences(scope);
  const cacheScope = JSON.stringify([connectionId, remote.draftScope]) as QueryScope;
  const catalogRefs = createConversationReferences(cacheScope);
  let disposed = false;
  const systemWorkspaces = new Map<string, WorkspaceRef>();
  const sessions = new Set<ReturnType<typeof createRemoteConversationSession>>();
  const drafts = new Set<ConversationDraft>();
  const assertSource = () => {
    if (disposed || remote.getState().status === 'retired')
      throw new ConversationReadError({ code: 'retired', retry: 'none' });
  };
  const read = async <T>(signal: AbortSignal, work: () => Promise<T>) => {
    assertSource();
    signal.throwIfAborted();
    try {
      const value = await work();
      assertSource();
      signal.throwIfAborted();
      return value;
    } catch (error) {
      throw error instanceof ConversationReadError
        ? error
        : new ConversationReadError(remoteConversationFailure(error));
    }
  };
  function outcome(start: RemoteStartOperation): OperationOutcome<Submission> {
    const operationId = refs.issue<OperationId>('operation', start.id);
    if (start.status === 'applied' && start.sessionId)
      return {
        state: 'applied',
        value: { conversation: { source: ref, sessionId: start.sessionId } },
      };
    if (start.status === 'rejected')
      return {
        state: 'rejected',
        failure: remoteConversationFailure({ code: start.error, detail: start.errorMessage }),
        operationId,
      };
    if (start.status === 'interrupted') return { state: 'interrupted', operationId };
    return { state: 'pending', operationId };
  }
  const state = createConversationState({
    availability: remoteAvailability(remote.getState(), false),
  });
  const catalogListeners = new Set<(kind: 'agents' | 'sessions') => void>();
  const sessionStatuses = new Map<string, ConversationListStatus>();
  const statusListeners = new Map<string, Set<() => void>>();
  const statusReadables = new Map<string, Readable<ConversationListStatus | undefined>>();
  const setSessionStatus = (sessionId: string, next: ConversationListStatus | undefined) => {
    const current = sessionStatuses.get(sessionId);
    if (current === next) return;
    if (next === undefined) sessionStatuses.delete(sessionId);
    else sessionStatuses.set(sessionId, next);
    for (const listener of statusListeners.get(sessionId) ?? []) listener();
  };
  const getSessionStatusReadable = (
    sessionId: string,
  ): Readable<ConversationListStatus | undefined> => {
    let readable = statusReadables.get(sessionId);
    if (!readable) {
      readable = {
        getSnapshot: () => sessionStatuses.get(sessionId),
        subscribe: (listener) => {
          let listeners = statusListeners.get(sessionId);
          if (!listeners) {
            listeners = new Set();
            statusListeners.set(sessionId, listeners);
          }
          listeners.add(listener);
          return () => {
            listeners?.delete(listener);
            if (listeners?.size === 0) statusListeners.delete(sessionId);
          };
        },
      };
      statusReadables.set(sessionId, readable);
    }
    return readable;
  };
  const created = new Set(remote.getStarts().flatMap((start) => start.sessionId ?? []));
  const unstate = remote.subscribeState(() => {
    state.set({ availability: remoteAvailability(remote.getState(), disposed) });
  });
  const unoperations = remote.subscribeOperations(() => {
    const fresh = remote
      .getStarts()
      .flatMap((start) =>
        start.sessionId && !created.has(start.sessionId) ? start.sessionId : [],
      );
    if (!fresh.length) return;
    for (const sessionId of fresh) created.add(sessionId);
    for (const listener of catalogListeners) listener('sessions');
  });
  return {
    draftScope: remote.draftScope,
    ref,
    scope,
    state,
    getDispatch: (...args) => (disposed ? undefined : remote.getDispatch(...args)),
    subscribeDispatches: remote.subscribeOperations,
    hasSubmission: (draftId) =>
      remote.getStarts().some((start) => start.draftId === draftId && !isUndelivered(start)),
    tasks: {
      supportsMutations: () =>
        remote.getState().taskMutations !== false &&
        Boolean(remote.tasks.pause && remote.tasks.resume && remote.tasks.create),
      list: (cursor, signal) =>
        read(signal, async () => {
          const page = await remote.tasks.list(
            cursor ? catalogRefs.resolve(cursor, 'tasks').id : undefined,
            signal,
          );
          return {
            items: page.items,
            ...(page.next ? { next: catalogRefs.issue<CatalogCursor>('tasks', page.next) } : {}),
          };
        }),
      listSessions: (taskId, cursor, signal) =>
        read(signal, async () => {
          const kind = `task-sessions:${taskId}`;
          const page = await remote.tasks.listSessions(
            taskId,
            cursor ? catalogRefs.resolve(cursor, kind).id : undefined,
            signal,
          );
          return {
            items: page.items.map((session) => ({
              ref: { source: ref, sessionId: session.id },
              agentId: session.agentId,
              title: session.title,
              updatedAt: session.updatedAt,
            })),
            ...(page.next ? { next: catalogRefs.issue<CatalogCursor>(kind, page.next) } : {}),
          };
        }),
      listRuns: (taskId, cursor, signal) =>
        read(signal, async () => {
          const kind = `task-runs:${taskId}`;
          const page = await remote.tasks.listRuns(
            taskId,
            cursor ? catalogRefs.resolve(cursor, kind).id : undefined,
            signal,
          );
          return {
            items: page.items,
            ...(page.next ? { next: catalogRefs.issue<CatalogCursor>(kind, page.next) } : {}),
          };
        }),
      get: (taskId, signal) =>
        read(signal, async () => {
          if (!remote.tasks.get) {
            throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
          }
          return remote.tasks.get(taskId, signal);
        }),
      pause: async (taskId) => {
        assertSource();
        if (!remote.tasks.pause) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        try {
          return await remote.tasks.pause(taskId);
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
      resume: async (taskId) => {
        assertSource();
        if (!remote.tasks.resume) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        try {
          return await remote.tasks.resume(taskId);
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
      run: async (taskId) => {
        assertSource();
        if (!remote.tasks.run) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        try {
          await remote.tasks.run(taskId);
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
      cancelRun: async (taskId, runId) => {
        assertSource();
        if (!remote.tasks.cancelRun) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        try {
          await remote.tasks.cancelRun(taskId, runId);
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
      create: async (input) => {
        assertSource();
        if (!remote.tasks.create) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        try {
          await remote.tasks.create(input);
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
      update: async (input) => {
        assertSource();
        if (!remote.tasks.update) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        try {
          return await remote.tasks.update(input);
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
      delete: async (taskId, options) => {
        assertSource();
        if (!remote.tasks.delete) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        try {
          await remote.tasks.delete(taskId, options);
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
    },
    catalog: {
      cacheScope,
      peekAgentAvatarUri: (digest) => (disposed ? undefined : remote.peekAvatarUri?.(digest)),
      readAgentAvatar: async (digest, signal) => {
        if (disposed || signal.aborted) return undefined;
        const uri = await remote.readAvatar?.(digest, signal);
        return disposed || signal.aborted ? undefined : uri;
      },
      subscribe: (listener) => {
        catalogListeners.add(listener);
        return () => {
          catalogListeners.delete(listener);
        };
      },
      listAgents: (cursor, signal) =>
        read(signal, async () => {
          const page = await remote.listAgents(
            cursor ? catalogRefs.resolve(cursor, 'agents').id : undefined,
            signal,
          );
          return {
            items: page.items.map((agent) => ({
              id: agent.id,
              ref: catalogRefs.issue<AgentRef>('agent', agent.id),
              name: agent.name,
              emoji: agent.emoji,
              ...(agent.agentType ? { agentType: agent.agentType } : {}),
              ...(agent.presetId ? { presetId: agent.presetId } : {}),
              ...(agent.modelDefaultKind ? { modelDefaultKind: agent.modelDefaultKind } : {}),
              ...(agent.permissionMode ? { permissionMode: agent.permissionMode } : {}),
              ...(agent.avatar ? { remoteAvatar: agent.avatar } : {}),
              modelName: agent.model?.name,
              ...(agent.model && {
                modelIdentity: { providerId: agent.model.providerId, modelId: agent.model.modelId },
                ...(agent.model.source ? { modelSource: agent.model.source } : {}),
                ...(agent.model.iconModelId ? { modelIconId: agent.model.iconModelId } : {}),
                ...(agent.model.providerIconHint
                  ? { modelProviderIconHint: agent.model.providerIconHint }
                  : {}),
              }),
              configuration:
                agent.model === undefined
                  ? ('unknown' as const)
                  : agent.model === null
                    ? ('unavailable' as const)
                    : ('available' as const),
            })),
            ...(page.next ? { next: catalogRefs.issue<CatalogCursor>('agents', page.next) } : {}),
          };
        }),
      supportsAgentControls: () =>
        remote.getState().agentControls !== false && Boolean(remote.getAgent),
      supportsAttention: () =>
        remote.getState().attention !== false &&
        Boolean(remote.listAttention && remote.syncCatalog),
      listAttention: ({ agent, kinds }, cursor, signal) =>
        read(signal, async () => {
          if (!remote.listAttention) {
            throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
          }
          const agentId = agent ? catalogRefs.resolve(agent, 'agent').id : undefined;
          const kind = JSON.stringify(['attention', agentId ?? '', ...(kinds ?? [])]);
          const page = await remote.listAttention(
            {
              ...(agentId ? { agentId } : {}),
              ...(kinds?.length ? { kinds } : {}),
              cursor: cursor ? catalogRefs.resolve(cursor, kind).id : undefined,
            },
            signal,
          );
          if (!cursor && !agentId && !kinds?.length) {
            const nextStatuses = new Map<string, ConversationListStatus>();
            for (const item of page.items) {
              if (item.kind === 'interaction') {
                nextStatuses.set(
                  item.sessionId,
                  item.interaction.kind === 'question' ? 'awaiting-input' : 'awaiting-approval',
                );
              } else if (!nextStatuses.has(item.sessionId)) {
                nextStatuses.set(
                  item.sessionId,
                  item.status === 'awaiting-approval' ? 'awaiting-approval' : 'running',
                );
              }
            }
            for (const existingId of [...sessionStatuses.keys()]) {
              if (!nextStatuses.has(existingId)) setSessionStatus(existingId, undefined);
            }
            for (const [sessionId, nextStatus] of nextStatuses) {
              setSessionStatus(sessionId, nextStatus);
            }
          }
          return {
            items: page.items,
            catalogEpoch: page.catalogEpoch,
            catalogRevision: page.catalogRevision,
            attentionRevision: page.attentionRevision,
            ...(page.summary ? { summary: page.summary } : {}),
            ...(page.next ? { next: catalogRefs.issue<CatalogCursor>(kind, page.next) } : {}),
          };
        }),
      syncCatalog: ({ catalogEpoch, sinceRevision, agent }, signal) =>
        read(signal, async () => {
          if (!remote.syncCatalog) {
            throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
          }
          const agentId = agent ? catalogRefs.resolve(agent, 'agent').id : undefined;
          return remote.syncCatalog(
            {
              ...(catalogEpoch ? { catalogEpoch } : {}),
              ...(sinceRevision ? { sinceRevision } : {}),
              ...(agentId ? { agentId } : {}),
            },
            signal,
          );
        }),
      notifyCatalogChanged: (domains) => {
        if (disposed) return;
        for (const domain of domains) {
          if (domain === 'agents' || domain === 'sessions') {
            for (const listener of catalogListeners) listener(domain);
          }
        }
      },
      listFollowups: (sessionId, cursor, signal) =>
        read(signal, async () => {
          if (!remote.listFollowups) {
            throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
          }
          const kind = `followups:${sessionId}`;
          const page = await remote.listFollowups(
            sessionId,
            cursor ? catalogRefs.resolve(cursor, kind).id : undefined,
            signal,
          );
          return {
            items: page.items,
            queueRevision: page.queueRevision,
            paused: page.paused,
            persistence: page.persistence,
            canPause: page.canPause,
            canSteer: page.canSteer,
            ...(page.next ? { next: catalogRefs.issue<CatalogCursor>(kind, page.next) } : {}),
          };
        }),
      supportsSessionManagement: () =>
        remote.getState().sessionManagement !== false && Boolean(remote.updateSession),
      restoreSession: async (sessionRef) => {
        assertSource();
        if (!remote.restoreSession) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        try {
          await remote.restoreSession(sessionRef.sessionId);
          assertSource();
          for (const listener of catalogListeners) listener('sessions');
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
      ...(remote.updateSession || remote.deleteSession || remote.listAttention
        ? {
            previewSession: (sessionRef) => {
              const sourceState = remote.getState();
              const status =
                remote.listAttention && sourceState.attention !== false
                  ? getSessionStatusReadable(sessionRef.sessionId)
                  : undefined;
              if (sourceState.sessionManagement === false) return status ? { status } : {};
              const availability = remoteAvailability(sourceState, disposed);
              const runMutation = async (
                work: () => Promise<unknown>,
              ): Promise<OperationOutcome<void>> => {
                try {
                  assertSource();
                  await work();
                  assertSource();
                  for (const listener of catalogListeners) listener('sessions');
                  return { state: 'applied', value: undefined };
                } catch (error) {
                  return {
                    state: 'rejected',
                    failure:
                      error instanceof ConversationReadError
                        ? error.failure
                        : remoteConversationFailure(error),
                  };
                }
              };
              return {
                ...(status ? { status } : {}),
                ...(remote.updateSession
                  ? {
                      rename: {
                        availability,
                        execute: ({ title }: { title: string }) =>
                          runMutation(() =>
                            remote.updateSession!({ sessionId: sessionRef.sessionId, title }),
                          ),
                      },
                      pin: {
                        availability,
                        execute: ({ pinned }: { pinned: boolean }) =>
                          runMutation(() =>
                            remote.updateSession!({ sessionId: sessionRef.sessionId, pinned }),
                          ),
                      },
                      setCompleted: {
                        availability,
                        execute: ({ completed }: { completed: boolean }) =>
                          runMutation(() =>
                            remote.updateSession!({ sessionId: sessionRef.sessionId, completed }),
                          ),
                      },
                    }
                  : {}),
                ...(remote.deleteSession
                  ? {
                      remove: {
                        availability,
                        execute: () =>
                          runMutation(() => remote.deleteSession!(sessionRef.sessionId)),
                      },
                    }
                  : {}),
              };
            },
          }
        : {}),
      getAgentDetail: (agent, sessionId, signal) =>
        read(signal, async () => {
          if (!remote.getAgent) {
            throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
          }
          const id = catalogRefs.resolve(agent, 'agent').id;
          return remote.getAgent(id, sessionId, signal);
        }),
      updateAgentControls: async (agent, patch) => {
        assertSource();
        if (!remote.updateAgentControls) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        const id = catalogRefs.resolve(agent, 'agent').id;
        try {
          const detail = await remote.updateAgentControls({ agentId: id, ...patch });
          assertSource();
          for (const listener of catalogListeners) listener('agents');
          return detail;
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        }
      },
      listModels: (agent, search, cursor, signal) =>
        read(signal, async () => {
          const id = catalogRefs.resolve(agent, 'agent').id;
          const kind = JSON.stringify(['models', id, search]);
          const page = await remote.listModels(
            id,
            search,
            cursor ? catalogRefs.resolve(cursor, kind).id : undefined,
            signal,
          );
          return {
            items: page.items,
            ...(page.next ? { next: catalogRefs.issue<CatalogCursor>(kind, page.next) } : {}),
          };
        }),
      listWorkspaces: (agent, cursor, signal) =>
        read(signal, async () => {
          const id = catalogRefs.resolve(agent, 'agent').id;
          const kind = `workspaces:${id}`;
          const page = await remote.listWorkspaces(
            id,
            cursor ? refs.resolve(cursor, kind).id : undefined,
            signal,
          );
          assertSource();
          signal.throwIfAborted();
          const systemRef = refs.issue<WorkspaceRef>(`workspace:${id}`, '', 'system');
          if (page.systemWorkspace) systemWorkspaces.set(id, systemRef);
          else systemWorkspaces.delete(id);
          return {
            items: [
              ...(!cursor && page.systemWorkspace
                ? [{ ref: systemRef, kind: 'system' as const }]
                : []),
              ...page.items.map((workspace) => ({
                id: workspace.id,
                ref: refs.issue<WorkspaceRef>(`workspace:${id}`, workspace.id),
                name: workspace.name,
              })),
            ],
            ...(page.next ? { next: refs.issue<CatalogCursor>(kind, page.next) } : {}),
          };
        }),
      listSessions: ({ agent, search, inTrash }, cursor, signal) =>
        read(signal, async () => {
          const id = agent ? catalogRefs.resolve(agent, 'agent').id : undefined;
          const kind = JSON.stringify(['sessions', id ?? '', search ?? '', Boolean(inTrash)]);
          const page = await remote.listSessions(
            id,
            cursor ? catalogRefs.resolve(cursor, kind).id : undefined,
            signal,
            search || inTrash
              ? { ...(search ? { search } : {}), ...(inTrash ? { inTrash } : {}) }
              : undefined,
          );
          for (const session of page.items) {
            if (inTrash) continue;
            if ((session.pendingInteractionCount ?? 0) > 0) {
              setSessionStatus(session.id, 'awaiting-approval');
            } else if (
              session.pendingInteractionCount === 0 &&
              sessionStatuses.get(session.id) === 'awaiting-approval'
            ) {
              setSessionStatus(session.id, undefined);
            }
          }
          return {
            items: page.items.map((session) => ({
              ref: { source: ref, sessionId: session.id },
              agentId: session.agentId,
              title: session.title,
              updatedAt: session.updatedAt,
              ...(session.pinned !== undefined ? { pinned: session.pinned } : {}),
              ...(session.completedAt !== undefined ? { completedAt: session.completedAt } : {}),
              ...(session.linkedSource ? { linkedSource: session.linkedSource } : {}),
              ...(session.lastActivityAt ? { lastActivityAt: session.lastActivityAt } : {}),
              ...(session.deletedAt ? { deletedAt: session.deletedAt } : {}),
              ...(session.pendingInteractionCount !== undefined
                ? { pendingInteractionCount: session.pendingInteractionCount }
                : {}),
            })),
            ...(page.next ? { next: catalogRefs.issue<CatalogCursor>(kind, page.next) } : {}),
          };
        }),
      prepareDraft: async (input, signal) => {
        assertSource();
        signal.throwIfAborted();
        const agentId = catalogRefs.resolve(input.agent, 'agent').id;
        const selected = input.workspace
          ? refs.resolve(input.workspace, `workspace:${agentId}`)
          : undefined;
        const workspace = !selected
          ? undefined
          : selected.version === 'system'
            ? systemWorkspaces.get(agentId) === input.workspace
              ? { kind: 'system' as const }
              : undefined
            : { kind: 'registered' as const, id: selected.id };
        let retired = false;
        let pending = false;
        let cachedPendingStart:
          | { id: string; value: ReturnType<typeof pendingSubmission> }
          | undefined;
        const assertDraft = () => {
          assertSource();
          if (retired) throw new ConversationReadError({ code: 'retired', retry: 'none' });
        };
        const submit = async (
          target: {
            agentId: string;
            workspace?: RemoteWorkspaceSelection;
            model?: RemoteModelSelection;
          },
          value: ConversationInput,
          replaceStartId?: string,
        ): Promise<OperationOutcome<Submission>> => {
          try {
            assertDraft();
            if (!target.workspace)
              throw new ConversationReadError({ code: 'invalid-input', retry: 'revise-input' });
            const preparedInput = remoteInput(value);
            pending = true;
            state.set(snapshot());
            return outcome(
              await remote.start({
                draftId: input.draftId,
                agentId: target.agentId,
                workspace: target.workspace,
                ...modelParam(target.model),
                ...(remote.getState().agentControls !== false && input.effort
                  ? { effort: input.effort }
                  : {}),
                ...(replaceStartId && { replaceStartId }),
                ...preparedInput,
              }),
            );
          } catch (error) {
            return {
              state: 'rejected',
              failure:
                error instanceof ConversationReadError
                  ? error.failure
                  : remoteConversationFailure(error),
            };
          } finally {
            pending = false;
            if (!retired) state.set(snapshot());
          }
        };
        function snapshot(): ReturnType<ConversationDraft['state']['getSnapshot']> {
          const sourceState = remote.getState();
          const availability = remoteAvailability(sourceState, retired || disposed);
          const starts = remote.getStarts();
          const own = starts.find((start) => start.draftId === input.draftId);
          const attachmentKey = `draft:${input.draftId}`;
          const staged = sourceState.attachmentDrafts?.find(
            (item) => item.key === attachmentKey && item.draftTarget?.agentId === agentId,
          );
          const target = staged?.draftTarget ?? {
            agentId,
            workspace,
            model: input.model,
          };
          const unsupportedModel =
            !!target.model && !staged?.sessionId && sourceState.sessionModelSelection === false;
          const ready: ConversationAction<ConversationInput, Submission>['availability'] =
            availability.state === 'disabled'
              ? availability
              : pending || (own && !isUndelivered(own))
                ? { state: 'disabled', reason: 'busy' }
                : availability;
          const start: ConversationAction<ConversationInput, Submission> = {
            availability:
              ready.state === 'disabled'
                ? ready
                : !target.workspace
                  ? { state: 'disabled', reason: 'workspace-required' }
                  : unsupportedModel
                    ? {
                        state: 'disabled',
                        reason:
                          staged && !staged.canReviseModel ? 'synchronizing' : 'model-unavailable',
                      }
                    : ready,
            execute: (value) => submit(target, value),
          };
          // A start that failed after its route left surfaces on the next draft instead of vanishing.
          const failed =
            own && isUndelivered(own)
              ? own
              : starts.findLast(
                  (item) =>
                    isUndelivered(item) &&
                    item.draftId !== input.draftId &&
                    ![...drafts].some((draft) => draft.id === item.draftId),
                );
          const recoverMessage = (failed: RemoteStartOperation) => {
            const resend = (value: ConversationInput, model?: RemoteModelSelection) =>
              submit(
                {
                  agentId: failed.agentId,
                  workspace: failed.workspace ?? { kind: 'registered', id: failed.workspaceId! },
                  model,
                },
                value,
                failed.id,
              );
            const message = undeliveredMessage(
              failed,
              refs.issue<OperationId>('operation', failed.id),
              { availability: ready, execute: (value) => resend(value, failed.model) },
              () => {
                assertSource();
                remote.discard(failed.id);
              },
            );
            const defaultOnly = !!failed.model && sourceState.sessionModelSelection === false;
            if (message && (message.failure?.code === 'model-unavailable' || defaultOnly)) {
              message.resendWithModel = {
                agent: catalogRefs.issue<AgentRef>('agent', failed.agentId),
                availability: ready,
                defaultOnly,
                execute: (model) => resend(message.input, model),
              };
            }
            return message;
          };
          const undelivered = failed && recoverMessage(failed);
          if (own?.status === 'pending') {
            if (cachedPendingStart?.id !== own.id) {
              cachedPendingStart = {
                id: own.id,
                value: pendingSubmission(own, refs.issue<OperationId>('operation', own.id)),
              };
            }
          } else {
            cachedPendingStart = undefined;
          }
          const pendingStart = cachedPendingStart?.value;
          const stage = (files: RemoteAttachment[], model?: RemoteModelSelection) => {
            assertDraft();
            remote.stageAttachments!(
              attachmentKey,
              { agentId, workspace: target.workspace!, ...modelParam(model) },
              files,
            );
          };
          const upload = sourceState.upload;
          return {
            inputPolicy: {
              ...REMOTE_INPUT_POLICY,
              attachments: sourceState.attachments === true,
            },
            sessionModelSelection: sourceState.sessionModelSelection === true,
            agentControls: sourceState.agentControls !== false,
            attachmentPreparation:
              target.workspace &&
              (!unsupportedModel || staged) &&
              sourceState.preupload &&
              remote.stageAttachments
                ? {
                    draft: staged,
                    stage: (files) => stage(files, target.model),
                    ...(staged?.canReviseModel && {
                      reviseModel: (model?: RemoteModelSelection) =>
                        stage(
                          staged.items.map(({ fileEntryId, name, mediaType }) => ({
                            fileEntryId,
                            name,
                            mediaType,
                          })),
                          model,
                        ),
                    }),
                  }
                : undefined,
            upload:
              upload?.draftId === input.draftId
                ? {
                    ...upload,
                    cancel: () => remote.cancelUpload?.(upload.id),
                  }
                : undefined,
            start,
            ...(own?.sessionId && own.status !== 'pending'
              ? {
                  created: {
                    conversation: { source: ref, sessionId: own.sessionId },
                    inputDraftId: own.inputDraftId,
                    agentId: own.agentId,
                    release: () => {
                      assertSource();
                      remote.release(own.id);
                    },
                  },
                }
              : {}),
            ...(pendingStart ? { pendingSubmission: pendingStart } : {}),
            ...(undelivered ? { undelivered } : {}),
          };
        }
        const state = createConversationState(snapshot());
        const unstate = remote.subscribeState(() => state.set(snapshot()));
        const unoperations = remote.subscribeOperations(() => {
          if (!retired) state.set(snapshot());
        });
        const draft: ConversationDraft = {
          id: input.draftId as DraftId,
          state,
          dispose: () => {
            if (retired) return;
            retired = true;
            unstate();
            unoperations();
            drafts.delete(draft);
            state.set(snapshot());
          },
        };
        drafts.add(draft);
        return draft;
      },
    },
    openSession: (address, signal) =>
      read(signal, async () => {
        if (address.source.kind !== 'desktop' || address.source.connectionId !== connectionId)
          throw new ConversationReadError({ code: 'invalid-input', retry: 'none' });
        const cached = remote.peekSession(address.sessionId);
        const initial = cached?.session ?? (await remote.readSession(address.sessionId, signal));
        assertSource();
        const session = createRemoteConversationSession(
          remote,
          address,
          initial,
          assertSource,
          () => sessions.delete(session),
          !cached,
        );
        sessions.add(session);
        return session;
      }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      unstate();
      unoperations();
      catalogListeners.clear();
      sessionStatuses.clear();
      statusListeners.clear();
      statusReadables.clear();
      state.set({ availability: remoteAvailability(remote.getState(), true) });
      for (const draft of drafts) draft.dispose();
      for (const session of sessions) session.dispose();
      sessions.clear();
      remote.dispose();
    },
  };
}
