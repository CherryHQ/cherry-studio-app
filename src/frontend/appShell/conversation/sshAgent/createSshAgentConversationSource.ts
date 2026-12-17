import type {
  SshCodingAgentModule,
  SshCodingAgentSessionSummary,
} from '@/shared/contracts/sshCodingAgent';

import type {
  AgentRef,
  AgentSummary,
  Availability,
  ConversationSource,
  ConversationSummary,
  QueryScope,
} from '../contracts';
import {
  ConversationReadError,
  createConversationReferences,
  createConversationState,
} from '../conversationState';

export function createSshAgentConversationSource(
  profileId: string,
  module: SshCodingAgentModule,
): ConversationSource {
  const scope = JSON.stringify(['ssh-agent', profileId]) as QueryScope;
  const refs = createConversationReferences(scope);
  const ref = { kind: 'ssh-agent', profileId } as const;
  const catalogListeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
  let disposed = false;

  const computeAvailability = (): Availability => {
    if (disposed) return { state: 'disabled', reason: 'retired' };
    const snapshot = module.getHostSnapshot(profileId);
    if (snapshot?.probeState === 'error') {
      return { state: 'disabled', reason: 'unreachable' };
    }
    return { state: 'enabled' };
  };

  const state = createConversationState({ availability: computeAvailability() });
  let previousSnapshot = module.getHostSnapshot(profileId);

  const unsubscribeHosts = module.subscribeHosts(() => {
    if (disposed) return;
    const next = module.getHostSnapshot(profileId);
    const nextAvailability = computeAvailability();
    const prevAvailability = state.getSnapshot().availability;
    if (
      nextAvailability.state !== prevAvailability.state ||
      (nextAvailability.state === 'disabled' &&
        prevAvailability.state === 'disabled' &&
        nextAvailability.reason !== prevAvailability.reason)
    ) {
      state.set({ availability: nextAvailability });
    }
    if (next !== previousSnapshot) {
      previousSnapshot = next;
      for (const listener of catalogListeners) {
        listener('agents');
        listener('sessions');
      }
    }
  });

  const engineCatalog = new Map(
    module.listEngineCatalog().map((entry) => [entry.id, entry] as const),
  );

  const toAgentSummary = (
    engineId: SshCodingAgentSessionSummary['engineId'],
    hostName: string,
    installed: boolean,
  ): AgentSummary => {
    const descriptor = engineCatalog.get(engineId);
    return {
      id: engineId,
      ref: refs.issue<AgentRef>('agent', engineId),
      source: ref,
      name: `${descriptor?.displayName ?? engineId} · ${hostName}`,
      groupName: hostName,
      configuration: installed ? 'available' : 'unavailable',
    };
  };

  const toConversationSummary = (session: SshCodingAgentSessionSummary): ConversationSummary => {
    const descriptor = engineCatalog.get(session.engineId);
    return {
      ref: { source: ref, sessionId: session.sessionId },
      agentId: session.engineId,
      title: session.title?.trim() || `${descriptor?.displayName ?? session.engineId}`,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  };

  return {
    ref,
    scope,
    state,
    catalog: {
      cacheScope: scope,
      subscribe: (listener) => {
        catalogListeners.add(listener);
        return () => {
          catalogListeners.delete(listener);
        };
      },
      listAgents: async (_cursor, signal) => {
        if (disposed) throw new ConversationReadError({ code: 'retired', retry: 'none' });
        signal.throwIfAborted();
        const host = module.getHostSnapshot(profileId);
        if (!host) return { items: [] };
        const seen = new Set<SshCodingAgentSessionSummary['engineId']>();
        const items: AgentSummary[] = [];
        for (const engine of host.report?.engines ?? []) {
          if (!engine.installed) continue;
          seen.add(engine.engineId);
          items.push(toAgentSummary(engine.engineId, host.profileName, true));
        }
        for (const session of host.sessions) {
          if (seen.has(session.engineId)) continue;
          seen.add(session.engineId);
          items.push(toAgentSummary(session.engineId, host.profileName, true));
        }
        return { items };
      },
      listSessions: async ({ agent }, _cursor, signal) => {
        if (disposed) throw new ConversationReadError({ code: 'retired', retry: 'none' });
        signal.throwIfAborted();
        const host = module.getHostSnapshot(profileId);
        const sessions = host?.sessions ?? (await module.listSessions(profileId, signal));
        const engineId = agent ? refs.resolve(agent, 'agent').id : undefined;
        const filtered = engineId
          ? sessions.filter((item) => item.engineId === engineId)
          : sessions;
        return { items: filtered.map(toConversationSummary) };
      },
      previewSession: (address) => ({
        status: {
          getSnapshot: () =>
            disposed ? undefined : module.getSessionStatus(profileId, address.sessionId),
          subscribe: (listener) =>
            module.subscribeSessionStatus(profileId, address.sessionId, listener),
        },
        remove: {
          availability: { state: 'enabled' },
          execute: async () => {
            if (disposed) return { state: 'rejected', failure: { code: 'retired', retry: 'none' } };
            try {
              await module.stopSession(profileId, address.sessionId, true);
              return { state: 'applied', value: undefined };
            } catch {
              return {
                state: 'rejected',
                failure: { code: 'target-unavailable', retry: 'read-again' },
              };
            }
          },
        },
      }),
    },
    dispose() {
      disposed = true;
      unsubscribeHosts();
      catalogListeners.clear();
      state.set({ availability: { state: 'disabled', reason: 'retired' } });
    },
  };
}
