import type {
  TeamAgent,
  TeamAgentModule,
  TeamSession,
  TeamSessionRef,
} from '@/shared/contracts/teamAgent';

import type {
  AgentRef,
  Availability,
  ConversationListStatus,
  ConversationSource,
  ConversationSummary,
  QueryScope,
  Readable,
} from '../contracts';
import {
  createConversationReferences,
  createConversationState,
  ConversationReadError,
} from '../conversationState';
import { teamSessionId, teamSessionRef } from './teamReferences';

const SCOPED_SESSION_REFETCH_WINDOW_MS = 2_000;

function sameAgentWithoutAvatar(left: TeamAgent, right: TeamAgent): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.name === right.name &&
      left.description === right.description &&
      left.groupName === right.groupName &&
      left.canCreateSession === right.canCreateSession &&
      left.status === right.status &&
      left.portraitKey === right.portraitKey &&
      left.maxInputLength === right.maxInputLength)
  );
}

function sameDirectoryContent(left: readonly TeamAgent[], right: readonly TeamAgent[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (!sameAgentWithoutAvatar(left[index], right[index])) return false;
  }
  return true;
}

export function createTeamConversationSource(
  bindingId: string,
  module: TeamAgentModule,
): ConversationSource {
  const context = module.getState().context;
  if (!context || context.bindingId !== bindingId)
    throw new ConversationReadError({ code: 'needs-repair', retry: 'repair-source' });
  const scope = JSON.stringify(['team', context.key]) as QueryScope;
  const refs = createConversationReferences(scope);
  const ref = { kind: 'team', bindingId } as const;
  const sessions = new Map<string, TeamSession>();
  const statusReadables = new Map<string, Readable<ConversationListStatus | undefined>>();
  const sessionActionsRevision = createConversationState(0);
  const bumpSessionActionsRevision = () => {
    sessionActionsRevision.set(sessionActionsRevision.getSnapshot() + 1);
  };
  const agentSessions = new Map<string, readonly TeamSession[]>();
  const agentSessionVersions = new Map<string, number>();
  const activeAgentReadSignals = new Set<AbortSignal>();
  const catalogListeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
  let sessionEpoch = 0;
  let nextAgentVersion = 0;
  let scopedSessionRefetchUntil = 0;
  let previousAgents = module.getState().agents;
  let disposed = false;
  const hasActiveAgentRead = () => {
    for (const activeSignal of activeAgentReadSignals) {
      if (!activeSignal.aborted) return true;
    }
    return false;
  };
  const invalidateAllAgentSessions = () => {
    sessionEpoch++;
    agentSessionVersions.clear();
    agentSessions.clear();
    scopedSessionRefetchUntil = 0;
  };
  const invalidateAgentSessions = (id: string) => {
    agentSessionVersions.set(id, ++nextAgentVersion);
    agentSessions.delete(id);
  };
  const commitAgentSessions = (
    id: string,
    loaded: readonly TeamSession[],
    startEpoch: number,
    startVersion: number,
  ) => {
    if (
      state.getSnapshot().availability.state !== 'enabled' ||
      sessionEpoch !== startEpoch ||
      (agentSessionVersions.get(id) ?? 0) !== startVersion
    ) {
      return;
    }
    agentSessions.set(id, loaded);
    let permissionChanged = false;
    const freshIds = new Set<string>();
    for (const session of loaded) {
      const sessionId = teamSessionId(session);
      freshIds.add(sessionId);
      const previous = sessions.get(sessionId);
      sessions.set(sessionId, session);
      if (Boolean(previous?.canDelete) !== Boolean(session.canDelete)) {
        permissionChanged = true;
      }
    }
    for (const [existingId, existingSession] of [...sessions.entries()]) {
      if (existingSession.agentId === id && !freshIds.has(existingId)) {
        sessions.delete(existingId);
        if (existingSession.canDelete) permissionChanged = true;
      }
    }
    if (permissionChanged) bumpSessionActionsRevision();
  };
  const loadAgentSessions = async (id: string, signal: AbortSignal) => {
    const startEpoch = sessionEpoch;
    const startVersion = agentSessionVersions.get(id) ?? 0;
    const loaded = await module.listSessions(id, signal);
    if (!signal.aborted && current()) {
      commitAgentSessions(id, loaded, startEpoch, startVersion);
    }
    return loaded;
  };
  const clearCaches = () => {
    const hadDeletableSession = [...sessions.values()].some((item) => item.canDelete);
    sessions.clear();
    invalidateAllAgentSessions();
    if (hadDeletableSession) bumpSessionActionsRevision();
  };
  const current = () => !disposed && module.getState().context?.key === context.key;
  const availability = (): Availability => {
    if (!current()) return { state: 'disabled', reason: 'retired' };
    const directory = module.getState();
    if (directory.phase === 'error' && directory.failure === 'not-visible') {
      clearCaches();
      return { state: 'disabled', reason: 'not-authorized' };
    }
    return { state: 'enabled' };
  };
  const state = createConversationState({ availability: availability() });
  const unstate = module.subscribe(() => {
    const previous = state.getSnapshot().availability;
    const next = availability();
    if (
      next.state !== previous.state ||
      (next.state === 'disabled' &&
        previous.state === 'disabled' &&
        next.reason !== previous.reason)
    )
      state.set({ availability: next });
    // The overlay observes portraits directly. Image completions must not refetch the catalog.
    const nextAgents = module.getState().agents;
    if (!sameDirectoryContent(previousAgents, nextAgents)) {
      previousAgents = nextAgents;
      invalidateAllAgentSessions();
      const suppressAgentsEvent = hasActiveAgentRead();
      for (const listener of catalogListeners) {
        if (!suppressAgentsEvent) listener('agents');
        listener('sessions');
      }
    }
  });
  const unsessions = module.subscribeSessions((agentId) => {
    if (agentId) {
      invalidateAgentSessions(agentId);
      scopedSessionRefetchUntil = Date.now() + SCOPED_SESSION_REFETCH_WINDOW_MS;
      const agentRef = refs.issue<AgentRef>('agent', agentId);
      for (const listener of catalogListeners) listener('sessions', agentRef);
      return;
    }
    invalidateAllAgentSessions();
    // Pass a single argument when unscoped to keep existing listener contracts intact.
    for (const listener of catalogListeners) listener('sessions');
  });
  const read = async <T>(signal: AbortSignal, work: () => Promise<T>) => {
    if (!current()) throw new ConversationReadError({ code: 'retired', retry: 'none' });
    signal.throwIfAborted();
    const result = await work();
    if (!current()) throw new ConversationReadError({ code: 'retired', retry: 'none' });
    signal.throwIfAborted();
    return result;
  };
  const summary = (session: TeamSession): ConversationSummary => {
    const id = teamSessionId(session);
    return {
      ref: { source: ref, sessionId: id },
      agentId: session.agentId,
      title:
        session.title?.trim() ||
        module.getState().agents.find((agent) => agent.id === session.agentId)?.name ||
        '',
      createdAt: session.createdAt,
    };
  };
  return {
    ref,
    scope,
    state,
    catalog: {
      cacheScope: scope,
      sessionActionsRevision,
      subscribe: (listener) => {
        catalogListeners.add(listener);
        return () => {
          catalogListeners.delete(listener);
        };
      },
      listAgents: (_cursor, signal) =>
        read(signal, async () => {
          activeAgentReadSignals.add(signal);
          try {
            await module.refresh();
          } finally {
            activeAgentReadSignals.delete(signal);
          }
          return {
            items: module.getState().agents.map((agent) => ({
              id: agent.id,
              ref: refs.issue<AgentRef>('agent', agent.id),
              source: ref,
              name: agent.name,
              ...(agent.avatarUri ? { avatarUri: agent.avatarUri } : {}),
              ...(agent.groupName && agent.groupName !== agent.name
                ? { groupName: agent.groupName }
                : {}),
              configuration: 'unknown' as const,
            })),
          };
        }),
      listSessions: ({ agent }, _cursor, signal) =>
        read(signal, async () => {
          if (module.getState().phase !== 'ready') await module.refresh();
          if (agent) {
            const id = refs.resolve(agent, 'agent').id;
            const rows = await loadAgentSessions(id, signal);
            return { items: rows.map(summary) };
          }
          const useCached = Date.now() <= scopedSessionRefetchUntil;
          scopedSessionRefetchUntil = 0;
          const agentIds = module.getState().agents.map((item) => item.id);
          const rows = await Promise.allSettled(
            agentIds.map(async (id) => {
              if (useCached) {
                const cached = agentSessions.get(id);
                if (cached) return cached;
              }
              return loadAgentSessions(id, signal);
            }),
          );
          const first = rows[0];
          if (first?.status === 'rejected' && rows.every((row) => row.status === 'rejected'))
            throw first.reason;
          return {
            items: rows.flatMap((row) =>
              row.status === 'fulfilled' ? row.value.map(summary) : [],
            ),
          };
        }),
      previewSession: (address) => {
        let target: TeamSessionRef;
        try {
          target = teamSessionRef(address.sessionId);
        } catch {
          return {};
        }
        const session = sessions.get(address.sessionId);
        let status = statusReadables.get(address.sessionId);
        if (!status) {
          status = {
            getSnapshot: () => (current() ? module.getSessionStatus(target) : undefined),
            subscribe: (listener) => module.subscribeSessionStatus(target, listener),
          };
          statusReadables.set(address.sessionId, status);
        }
        return {
          status,
          ...(session?.canDelete
            ? {
                remove: {
                  availability: { state: 'enabled' },
                  execute: async () => {
                    if (!current())
                      return { state: 'rejected', failure: { code: 'retired', retry: 'none' } };
                    try {
                      await module.deleteSession(session);
                      return { state: 'applied', value: undefined };
                    } catch {
                      return {
                        state: 'rejected',
                        failure: { code: 'target-unavailable', retry: 'read-again' },
                      };
                    }
                  },
                },
              }
            : {}),
        };
      },
    },
    dispose() {
      disposed = true;
      unstate();
      unsessions();
      activeAgentReadSignals.clear();
      catalogListeners.clear();
      statusReadables.clear();
      clearCaches();
      state.set({ availability: { state: 'disabled', reason: 'retired' } });
    },
  };
}
