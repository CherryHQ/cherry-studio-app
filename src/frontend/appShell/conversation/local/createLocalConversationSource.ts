import { v7 as uuidv7 } from 'uuid';

import { removeCardDrafts } from '@/frontend/data/cardDrafts';
import type { AgentProtocol } from '@/shared/contracts/agent';
import type {
  AgentSessionEntity,
  ListAgentSessionsQueryParams,
} from '@/shared/data/api/schemas/agentSessions';
import type { ApiClient } from '@/shared/data/api/types';

import type {
  AgentRef,
  Availability,
  CatalogCursor,
  ConversationSource,
  ConversationRef,
  ConversationSummary,
  QueryScope,
} from '../contracts';
import {
  createConversationReferences,
  createConversationState,
  ConversationReadError,
} from '../conversationState';
import { createLocalConversationGroupStatus } from './localConversationGroupStatus';
import {
  createLocalConversationPreview,
  type ConversationReadMarks,
} from './localConversationPreview';

/**
 * Local catalogs and one-shot transcript reads for data export. Chat observation and execution
 * stay with the chat page's own client.
 */
export function createLocalConversationSource(input: {
  agent: AgentProtocol;
  api: ApiClient;
  readMarks?: ConversationReadMarks;
  onSessionChanged?: (sessionId: string) => void;
}): ConversationSource {
  const ref = { kind: 'local' } as const;
  const scope = uuidv7() as QueryScope;
  const refs = createConversationReferences(scope);
  const groupStatus = createLocalConversationGroupStatus(input);
  let disposed = false;
  const assertSource = () => {
    if (disposed) throw new ConversationReadError({ code: 'retired', retry: 'none' });
  };
  const MAX_TRACKED_SESSIONS = 2048;
  const sessionMeta = new Map<string, { agentId: string; hasChildren?: boolean }>();
  const rememberSession = (session: AgentSessionEntity) => {
    if (!session.agentId) return;
    if (sessionMeta.has(session.id)) sessionMeta.delete(session.id);
    sessionMeta.set(session.id, { agentId: session.agentId, hasChildren: session.hasChildren });
    if (sessionMeta.size > MAX_TRACKED_SESSIONS) {
      const oldest = sessionMeta.keys().next().value;
      if (oldest !== undefined) sessionMeta.delete(oldest);
    }
  };
  const catalogListeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
  const publishCatalog = (kind: 'agents' | 'sessions', agent?: AgentRef) => {
    if (disposed) return;
    for (const listener of catalogListeners) {
      if (agent !== undefined) listener(kind, agent);
      else listener(kind);
    }
  };
  let unchanges: (() => void) | undefined;
  const observeChanges = () =>
    input.api.subscribeChanges?.((paths) => {
      const affectsAgents = paths.some((path) => /^\/agents(?:\/[^/]+)?$/.test(path));
      if (affectsAgents) publishCatalog('agents');
      // A Session's message paths change with usage, not with its catalog row.
      let hasSessionRoot = false;
      const changedSessionIds: string[] = [];
      const scopedAgentIds = new Set<string>();
      for (const path of paths) {
        if (path === '/agent-sessions') {
          hasSessionRoot = true;
        } else {
          const sessionMatch = /^\/agent-sessions\/([^/]+)$/.exec(path);
          if (sessionMatch?.[1]) {
            changedSessionIds.push(sessionMatch[1]);
          } else {
            const agentSessionsMatch = /^\/agents\/([^/]+)\/sessions$/.exec(path);
            if (agentSessionsMatch?.[1]) scopedAgentIds.add(agentSessionsMatch[1]);
          }
        }
      }
      if (!hasSessionRoot && changedSessionIds.length === 0 && scopedAgentIds.size === 0) return;
      const hasBroadMutation =
        affectsAgents || paths.some((path) => path === '/trash' || path.startsWith('/trash/'));
      if (!hasBroadMutation) {
        if (scopedAgentIds.size > 0) {
          for (const agentId of scopedAgentIds) {
            publishCatalog('sessions', refs.issue<AgentRef>('agent', agentId));
          }
          return;
        }
        if (changedSessionIds.length > 0 && changedSessionIds.every((id) => sessionMeta.has(id))) {
          const affectedAgentIds = new Set(
            changedSessionIds.map((id) => sessionMeta.get(id)!.agentId),
          );
          for (const agentId of affectedAgentIds) {
            publishCatalog('sessions', refs.issue<AgentRef>('agent', agentId));
          }
          return;
        }
      }
      publishCatalog('sessions');
    });
  const state = createConversationState<{ availability: Availability }>({
    availability: { state: 'enabled' },
  });
  const toSummary = (session: AgentSessionEntity): ConversationSummary => {
    rememberSession(session);
    return {
      ref: { source: ref, sessionId: session.id },
      agentId: session.agentId,
      title: session.name,
      createdAt: session.createdAt,
      updatedAt: session.lastActivityAt,
      forkedFromSessionId: session.forkedFromSessionId,
      hasChildren: session.hasChildren,
    };
  };
  const readSessions = async (
    {
      agent,
      parent,
      includeBranches = false,
    }: { agent?: AgentRef; parent?: ConversationRef; includeBranches?: boolean },
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ) => {
    assertSource();
    signal.throwIfAborted();
    if (parent && parent.source.kind !== 'local')
      throw new ConversationReadError({ code: 'invalid-input', retry: 'none' });
    const agentId = agent ? refs.resolve(agent, 'agent').id : undefined;
    const key = parent
      ? `children:${parent.sessionId}`
      : `sessions:${agentId ?? ''}:${includeBranches ? 'all' : 'roots'}`;
    const query: ListAgentSessionsQueryParams = {
      agentId,
      ...(parent
        ? { parentSessionId: parent.sessionId }
        : includeBranches
          ? {}
          : { groupBy: 'root' }),
      cursor: cursor ? refs.resolve(cursor, key).id : undefined,
    };
    const result = await input.api.get('/agent-sessions', { query, signal });
    assertSource();
    signal.throwIfAborted();
    return {
      items: result.items.map(toSummary),
      ...(result.nextCursor ? { next: refs.issue<CatalogCursor>(key, result.nextCursor) } : {}),
    };
  };
  return {
    ref,
    scope,
    state,
    catalog: {
      subscribe: (listener) => {
        if (disposed) return () => {};
        catalogListeners.add(listener);
        unchanges ??= observeChanges();
        return () => {
          catalogListeners.delete(listener);
          if (!catalogListeners.size) {
            unchanges?.();
            unchanges = undefined;
          }
        };
      },
      readTranscript: async (address, signal) => {
        assertSource();
        signal.throwIfAborted();
        if (address.source.kind !== 'local')
          throw new ConversationReadError({ code: 'invalid-input', retry: 'none' });
        const snapshot = await input.api.get(
          `/agent-sessions/${address.sessionId}/messages/transcript`,
          { signal },
        );
        assertSource();
        signal.throwIfAborted();
        return {
          title: snapshot.session.name,
          assistantName: snapshot.assistantName,
          messages: snapshot.messages.map((message) => ({
            ...message,
            modelName:
              message.inferenceSnapshot?.status === 'supported'
                ? message.inferenceSnapshot.snapshot.model.name.trim() || undefined
                : undefined,
          })),
        };
      },
      readSessionPath: async (address, signal) => {
        assertSource();
        signal.throwIfAborted();
        if (address.source.kind !== 'local')
          throw new ConversationReadError({ code: 'invalid-input', retry: 'none' });
        const sessions = await input.api.get(`/agent-sessions/${address.sessionId}/path`, {
          signal,
        });
        assertSource();
        signal.throwIfAborted();
        return sessions.map(toSummary);
      },
      previewSession: (address, options) =>
        createLocalConversationPreview({
          ...input,
          address,
          status: options?.includeDescendants
            ? groupStatus.read({ sessionId: address.sessionId })
            : undefined,
          assertSource,
          onChanged: (id, action) => {
            const meta = sessionMeta.get(id);
            if (action === 'remove') {
              sessionMeta.delete(id);
              removeCardDrafts(id);
            }
            const scopedAgent =
              meta && (action === 'rename' || !meta.hasChildren)
                ? refs.issue<AgentRef>('agent', meta.agentId)
                : undefined;
            publishCatalog('sessions', scopedAgent);
            input.onSessionChanged?.(id);
          },
        }),
      previewAgent: (agent) => {
        assertSource();
        return groupStatus.read({ agentId: refs.resolve(agent, 'agent').id });
      },
      listAgents: async (cursor, signal) => {
        assertSource();
        signal.throwIfAborted();
        const page = cursor ? Number(refs.resolve(cursor, 'agents').id) : 1;
        if (!Number.isInteger(page) || page < 1)
          throw new ConversationReadError({ code: 'invalid-input', retry: 'none' });
        const result = await input.api.get('/agents', { query: { page, limit: 100 }, signal });
        assertSource();
        signal.throwIfAborted();
        return {
          items: result.items.map((agent) => ({
            id: agent.id,
            ref: refs.issue<AgentRef>('agent', agent.id),
            source: ref,
            name: agent.name,
            configuration: agent.model ? ('available' as const) : ('unavailable' as const),
            modelName: agent.modelName,
            avatar: agent.avatar,
            avatarUri: agent.avatarUri,
            ...(agent.isManaged && { isManaged: true }),
          })),
          ...(page * 100 < result.total
            ? { next: refs.issue<CatalogCursor>('agents', String(page + 1)) }
            : {}),
        };
      },
      listSessions: readSessions,
      listSessionChildren: (parent, cursor, signal) => readSessions({ parent }, cursor, signal),
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      groupStatus.dispose();
      state.set({ availability: { state: 'disabled', reason: 'retired' } });
      unchanges?.();
      unchanges = undefined;
      catalogListeners.clear();
      sessionMeta.clear();
    },
  };
}
