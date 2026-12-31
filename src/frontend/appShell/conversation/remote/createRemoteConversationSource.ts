import type {
  RemoteAgentSource,
  RemoteAttachment,
  RemoteAttentionItem,
  RemoteEffortSelection,
  RemoteModelSelection,
  RemoteStartOperation,
  RemoteWorkspaceSelection,
} from '@/shared/contracts/remoteAgent';

import {
  type AgentRef,
  type CatalogCursor,
  type ConversationAction,
  type ConversationListStatus,
  higherConversationListStatus,
  type OperationOutcome,
  type QueryScope,
  type Readable,
  type WorkspaceRef,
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
  const isRetired = () => disposed || remote.getState().status === 'retired';
  const assertSource = () => {
    if (isRetired()) throw new ConversationReadError({ code: 'retired', retry: 'none' });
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
  const isSessionManagementConfirmed = (sourceState = remote.getState()) =>
    !disposed && sourceState.sessionManagement === true && Boolean(remote.updateSession);
  const state = createConversationState({
    availability: remoteAvailability(remote.getState(), false),
  });
  const sessionManagement = createConversationState(isSessionManagementConfirmed());
  const sessionActionsRevision = createConversationState(0);
  const incrementalSyncActive = createConversationState(false);
  const catalogListeners = new Set<(kind: 'agents' | 'sessions') => void>();
  const pendingSessionMutations = new Set<string>();
  const pendingAgentControlUpdates = new Set<string>();
  const agentControlUpdateListeners = new Map<string, Set<() => void>>();
  const agentControlUpdateReadables = new Map<string, Readable<boolean>>();
  const sessionStatuses = new Map<string, ConversationListStatus>();
  const sessionAgentIds = new Map<string, string>();
  let attentionVersion = 0;
  const statusListeners = new Map<string, Set<() => void>>();
  const statusReadables = new Map<string, Readable<ConversationListStatus | undefined>>();
  const agentStatuses = new Map<string, ConversationListStatus>();
  const agentStatusListeners = new Map<string, Set<() => void>>();
  const agentStatusReadables = new Map<string, Readable<ConversationListStatus | undefined>>();
  const setAgentStatus = (agentId: string, next: ConversationListStatus | undefined) => {
    const current = agentStatuses.get(agentId);
    if (current === next) return;
    if (next === undefined) agentStatuses.delete(agentId);
    else agentStatuses.set(agentId, next);
    for (const listener of agentStatusListeners.get(agentId) ?? []) listener();
  };
  const recomputeAgentStatuses = () => {
    const nextAgentStatuses = new Map<string, ConversationListStatus>();
    for (const [sessionId, sessionStatus] of sessionStatuses) {
      const agentId = sessionAgentIds.get(sessionId);
      if (!agentId) continue;
      const merged = higherConversationListStatus(nextAgentStatuses.get(agentId), sessionStatus);
      if (merged) nextAgentStatuses.set(agentId, merged);
    }
    for (const existingAgentId of [...agentStatuses.keys()]) {
      if (!nextAgentStatuses.has(existingAgentId)) setAgentStatus(existingAgentId, undefined);
    }
    for (const [agentId, nextStatus] of nextAgentStatuses) {
      setAgentStatus(agentId, nextStatus);
    }
  };
  const setSessionStatus = (
    sessionId: string,
    next: ConversationListStatus | undefined,
    agentId?: string,
    recomputeAgents = true,
  ) => {
    if (agentId) sessionAgentIds.set(sessionId, agentId);
    const current = sessionStatuses.get(sessionId);
    if (current === next) {
      if (recomputeAgents && agentId && next !== undefined) recomputeAgentStatuses();
      return;
    }
    if (next === undefined) sessionStatuses.delete(sessionId);
    else sessionStatuses.set(sessionId, next);
    for (const listener of statusListeners.get(sessionId) ?? []) listener();
    if (recomputeAgents) recomputeAgentStatuses();
  };
  const applyAttentionStatuses = (items: readonly RemoteAttentionItem[]) => {
    if (disposed) return;
    attentionVersion += 1;
    // Resolve interaction-backed statuses per execution first so a concrete `question` interaction
    // is not overshadowed by its own execution's coarse `awaiting-approval` status.
    const interactionStatusesByExecution = new Map<string, ConversationListStatus>();
    const nextStatuses = new Map<string, ConversationListStatus>();
    for (const item of items) {
      if (item.agentId) sessionAgentIds.set(item.sessionId, item.agentId);
      if (item.kind !== 'interaction') continue;
      const interactionStatus: ConversationListStatus =
        item.interaction.kind === 'question' ? 'awaiting-input' : 'awaiting-approval';
      const executionKey = `${item.sessionId}:${item.interaction.executionId}`;
      const mergedExecution = higherConversationListStatus(
        interactionStatusesByExecution.get(executionKey),
        interactionStatus,
      );
      if (mergedExecution) interactionStatusesByExecution.set(executionKey, mergedExecution);
      const mergedSession = higherConversationListStatus(
        nextStatuses.get(item.sessionId),
        interactionStatus,
      );
      if (mergedSession) nextStatuses.set(item.sessionId, mergedSession);
    }
    for (const item of items) {
      if (item.kind !== 'execution') continue;
      const executionKey = `${item.sessionId}:${item.executionId}`;
      if (interactionStatusesByExecution.has(executionKey)) continue;
      const executionStatus: ConversationListStatus =
        item.status === 'awaiting-approval' ? 'awaiting-approval' : 'running';
      const mergedSession = higherConversationListStatus(
        nextStatuses.get(item.sessionId),
        executionStatus,
      );
      if (mergedSession) nextStatuses.set(item.sessionId, mergedSession);
    }
    for (const existingId of [...sessionStatuses.keys()]) {
      if (!nextStatuses.has(existingId)) setSessionStatus(existingId, undefined, undefined, false);
    }
    for (const [sessionId, nextStatus] of nextStatuses) {
      setSessionStatus(sessionId, nextStatus, undefined, false);
    }
    recomputeAgentStatuses();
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
  const getAgentStatusReadable = (
    agentId: string,
  ): Readable<ConversationListStatus | undefined> => {
    let readable = agentStatusReadables.get(agentId);
    if (!readable) {
      readable = {
        getSnapshot: () => agentStatuses.get(agentId),
        subscribe: (listener) => {
          let listeners = agentStatusListeners.get(agentId);
          if (!listeners) {
            listeners = new Set();
            agentStatusListeners.set(agentId, listeners);
          }
          listeners.add(listener);
          return () => {
            listeners?.delete(listener);
            if (listeners?.size === 0) agentStatusListeners.delete(agentId);
          };
        },
      };
      agentStatusReadables.set(agentId, readable);
    }
    return readable;
  };
  const setAgentControlsUpdating = (agentId: string, active: boolean) => {
    const wasActive = pendingAgentControlUpdates.has(agentId);
    if (wasActive === active) return;
    if (active) pendingAgentControlUpdates.add(agentId);
    else pendingAgentControlUpdates.delete(agentId);
    for (const listener of agentControlUpdateListeners.get(agentId) ?? []) listener();
  };
  const getAgentControlsUpdatingReadable = (agentId: string): Readable<boolean> => {
    let readable = agentControlUpdateReadables.get(agentId);
    if (!readable) {
      readable = {
        getSnapshot: () => pendingAgentControlUpdates.has(agentId),
        subscribe: (listener) => {
          let listeners = agentControlUpdateListeners.get(agentId);
          if (!listeners) {
            listeners = new Set();
            agentControlUpdateListeners.set(agentId, listeners);
          }
          listeners.add(listener);
          return () => {
            listeners?.delete(listener);
            if (listeners?.size === 0) agentControlUpdateListeners.delete(agentId);
          };
        },
      };
      agentControlUpdateReadables.set(agentId, readable);
    }
    return readable;
  };
  const created = new Set(remote.getStarts().flatMap((start) => start.sessionId ?? []));
  const unstate = remote.subscribeState(() => {
    const nextState = remote.getState();
    state.set({ availability: remoteAvailability(nextState, disposed) });
    const nextSessionManagement = isSessionManagementConfirmed(nextState);
    if (nextSessionManagement !== sessionManagement.getSnapshot()) {
      sessionManagement.set(nextSessionManagement);
      sessionActionsRevision.set(sessionActionsRevision.getSnapshot() + 1);
    }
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
      reconcileAttentionStatuses: (items) => {
        applyAttentionStatuses(items);
      },
      listAttention: ({ agent, kinds, reconcile = true }, cursor, signal) =>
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
          if (reconcile && !cursor && !agentId && !kinds?.length && !page.next) {
            applyAttentionStatuses(page.items);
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
      incrementalSyncActive,
      setIncrementalSyncActive: (active) => {
        if (disposed) return;
        incrementalSyncActive.set(active);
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
      supportsSessionManagement: () => isSessionManagementConfirmed(),
      searchSupported: sessionManagement,
      sessionActionsRevision,
      ...(remote.listAttention
        ? {
            previewAgent: (agentRef) => {
              const id = catalogRefs.resolve(agentRef, 'agent').id;
              return getAgentStatusReadable(id);
            },
          }
        : {}),
      ...(remote.updateSession || remote.deleteSession || remote.listAttention
        ? {
            previewSession: (sessionRef) => {
              const sourceState = remote.getState();
              const status =
                remote.listAttention && sourceState.attention !== false
                  ? getSessionStatusReadable(sessionRef.sessionId)
                  : undefined;
              if (sourceState.sessionManagement !== true) return status ? { status } : {};
              const availability = remoteAvailability(sourceState, disposed);
              const runMutation = async (
                actionKey: string,
                work: () => Promise<unknown>,
              ): Promise<OperationOutcome<void>> => {
                const mutationKey = `${sessionRef.sessionId}:${actionKey}`;
                if (pendingSessionMutations.has(mutationKey)) {
                  return { state: 'rejected', failure: { code: 'conflict', retry: 'read-again' } };
                }
                pendingSessionMutations.add(mutationKey);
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
                } finally {
                  pendingSessionMutations.delete(mutationKey);
                }
              };
              return {
                ...(status ? { status } : {}),
                ...(remote.updateSession
                  ? {
                      rename: {
                        availability,
                        execute: ({ title }: { title: string }) =>
                          runMutation('rename', () =>
                            remote.updateSession!({ sessionId: sessionRef.sessionId, title }),
                          ),
                      },
                      pin: {
                        availability,
                        execute: ({ pinned }: { pinned: boolean }) =>
                          runMutation('pin', () =>
                            remote.updateSession!({ sessionId: sessionRef.sessionId, pinned }),
                          ),
                      },
                      setCompleted: {
                        availability,
                        execute: ({ completed }: { completed: boolean }) =>
                          runMutation('setCompleted', () =>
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
                          runMutation('remove', () => remote.deleteSession!(sessionRef.sessionId)),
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
      observeAgentControlsUpdating: (agent) =>
        getAgentControlsUpdatingReadable(catalogRefs.resolve(agent, 'agent').id),
      updateAgentControls: async (agent, patch) => {
        assertSource();
        if (!remote.updateAgentControls) {
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        }
        const id = catalogRefs.resolve(agent, 'agent').id;
        if (pendingAgentControlUpdates.has(id)) {
          throw new ConversationReadError({ code: 'conflict', retry: 'read-again' });
        }
        setAgentControlsUpdating(id, true);
        try {
          const detail = await remote.updateAgentControls({ agentId: id, ...patch });
          assertSource();
          for (const listener of catalogListeners) listener('agents');
          return detail;
        } catch (error) {
          throw error instanceof ConversationReadError
            ? error
            : new ConversationReadError(remoteConversationFailure(error));
        } finally {
          setAgentControlsUpdating(id, false);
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
      listSessions: ({ agent, search }, cursor, signal) =>
        read(signal, async () => {
          const id = agent ? catalogRefs.resolve(agent, 'agent').id : undefined;
          const kind = JSON.stringify(['sessions', id ?? '', search ?? '']);
          const startAttentionVersion = attentionVersion;
          const page = await remote.listSessions(
            id,
            cursor ? catalogRefs.resolve(cursor, kind).id : undefined,
            signal,
            search ? { search } : undefined,
          );
          const canApplySummaryHints = attentionVersion === startAttentionVersion;
          let shouldRecomputeAgents = false;
          for (const session of page.items) {
            if (session.agentId && sessionAgentIds.get(session.id) !== session.agentId) {
              sessionAgentIds.set(session.id, session.agentId);
              if (sessionStatuses.has(session.id)) shouldRecomputeAgents = true;
            }
            if (!canApplySummaryHints) continue;
            if ((session.pendingInteractionCount ?? 0) > 0) {
              if (sessionStatuses.get(session.id) !== 'awaiting-input') {
                setSessionStatus(session.id, 'awaiting-approval', session.agentId, false);
                shouldRecomputeAgents = true;
              }
            } else if (
              session.pendingInteractionCount === 0 &&
              (sessionStatuses.get(session.id) === 'awaiting-approval' ||
                sessionStatuses.get(session.id) === 'awaiting-input')
            ) {
              setSessionStatus(session.id, undefined, session.agentId, false);
              shouldRecomputeAgents = true;
            }
          }
          if (shouldRecomputeAgents) recomputeAgentStatuses();
          return {
            items: page.items.map((session) => ({
              ref: { source: ref, sessionId: session.id },
              agentId: session.agentId,
              title: session.title,
              updatedAt: session.updatedAt,
              ...(session.pinned !== undefined ? { pinned: session.pinned } : {}),
              ...(session.completedAt !== undefined ? { completedAt: session.completedAt } : {}),
              ...(session.lastActivityAt ? { lastActivityAt: session.lastActivityAt } : {}),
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
                ...(!replaceStartId &&
                remote.getState().agentControls !== false &&
                value.remoteEffort
                  ? { effort: value.remoteEffort }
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
                if (retired || isRetired()) return;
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
          const stage = (
            files: RemoteAttachment[],
            model?: RemoteModelSelection,
            effort?: RemoteEffortSelection,
          ) => {
            assertDraft();
            remote.stageAttachments!(
              attachmentKey,
              {
                agentId,
                workspace: target.workspace!,
                ...modelParam(model),
                ...(effort && remote.getState().agentControls !== false ? { effort } : {}),
              },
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
                    stage: (files, options) => stage(files, target.model, options?.effort),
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
                    cancel: () => {
                      if (retired || isRetired()) return;
                      remote.cancelUpload?.(upload.id);
                    },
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
                      if (retired || isRetired()) return;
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
      pendingSessionMutations.clear();
      pendingAgentControlUpdates.clear();
      agentControlUpdateListeners.clear();
      agentControlUpdateReadables.clear();
      sessionStatuses.clear();
      sessionAgentIds.clear();
      statusListeners.clear();
      statusReadables.clear();
      agentStatuses.clear();
      agentStatusListeners.clear();
      agentStatusReadables.clear();
      state.set({ availability: remoteAvailability(remote.getState(), true) });
      if (sessionManagement.getSnapshot()) {
        sessionManagement.set(false);
        sessionActionsRevision.set(sessionActionsRevision.getSnapshot() + 1);
      }
      incrementalSyncActive.set(false);
      for (const draft of drafts) draft.dispose();
      for (const session of sessions) session.dispose();
      sessions.clear();
      remote.dispose();
    },
  };
}
