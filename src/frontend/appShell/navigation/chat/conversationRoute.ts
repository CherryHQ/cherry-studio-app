import { useGlobalSearchParams, usePathname } from 'expo-router';
import { v7 as uuidv7 } from 'uuid';

import type { ConversationRef, ConversationSourceRef } from '@/frontend/appShell/conversation';

import { chatHref, invalidateLocalDraftHandoffs, parseChatRoute } from './chatRoute';
import {
  invalidateRemoteDraftHandoffs,
  remoteChatHref,
  parseRemoteChatRoute,
  type RemoteChatRouteParams,
} from './remoteChatRoute';

export type NewConversationTarget = {
  source: ConversationSourceRef;
  agentId: string;
};

function createLocalNewConversationHref(agentId: string) {
  invalidateLocalDraftHandoffs();
  return chatHref({
    agentId,
    kind: 'draft',
    draftId: uuidv7(),
  });
}

function createDesktopNewConversationHref(connectionId: string, agentId: string) {
  invalidateRemoteDraftHandoffs();
  return remoteChatHref({
    connectionId,
    agentId,
    sessionId: undefined,
    draftId: uuidv7(),
  });
}

/**
 * Builds a source-specific draft route for starting a new conversation under an Agent.
 * Call imperatively on user action because local/desktop drafts allocate fresh per-action tokens.
 */
export function createNewConversationHref(target: NewConversationTarget) {
  return target.source.kind === 'local'
    ? createLocalNewConversationHref(target.agentId)
    : createDesktopNewConversationHref(target.source.connectionId, target.agentId);
}

/** Route encoding is confined to navigation; consumers hold source-independent addresses. */
export function conversationHref(ref: ConversationRef) {
  return ref.source.kind === 'local'
    ? chatHref({ kind: 'session', sessionId: ref.sessionId })
    : remoteChatHref({ connectionId: ref.source.connectionId, sessionId: ref.sessionId });
}
/** Navigation is the only presentation boundary that encodes local/desktop routes. */
export function useConversationTarget(source: ConversationSourceRef) {
  const params = useGlobalSearchParams<RemoteChatRouteParams>();
  const pathname = usePathname();
  const local = parseChatRoute(params);
  const remote = parseRemoteChatRoute(params);
  const target =
    source.kind === 'local'
      ? pathname === '/' && local.status === 'ready'
        ? local.target
        : undefined
      : pathname === '/remote' && remote.connectionId === source.connectionId
        ? remote
        : undefined;
  return {
    sessionId: target && 'sessionId' in target ? target.sessionId : undefined,
    agentId: target && 'agentId' in target ? target.agentId : undefined,
  };
}
