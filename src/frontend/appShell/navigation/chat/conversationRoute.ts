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
import {
  parseSshAgentChatRoute,
  sshAgentChatHref,
  type SshAgentChatRouteParams,
} from './sshAgentChatRoute';
import { parseTeamChatRoute, teamChatHref, type TeamChatRouteParams } from './teamChatRoute';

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
  if (target.source.kind === 'team')
    return teamChatHref({
      bindingId: target.source.bindingId,
      agentId: target.agentId,
      sessionId: undefined,
    });
  if (target.source.kind === 'ssh-agent')
    return sshAgentChatHref({
      profileId: target.source.profileId,
      engineId: target.agentId,
      sessionId: undefined,
    });
  return target.source.kind === 'local'
    ? createLocalNewConversationHref(target.agentId)
    : createDesktopNewConversationHref(target.source.connectionId, target.agentId);
}

/** Route encoding is confined to navigation; consumers hold source-independent addresses. */
export function conversationHref(ref: ConversationRef) {
  if (ref.source.kind === 'team')
    return teamChatHref({ bindingId: ref.source.bindingId, sessionId: ref.sessionId });
  if (ref.source.kind === 'ssh-agent')
    return sshAgentChatHref({ profileId: ref.source.profileId, sessionId: ref.sessionId });
  return ref.source.kind === 'local'
    ? chatHref({ kind: 'session', sessionId: ref.sessionId })
    : remoteChatHref({ connectionId: ref.source.connectionId, sessionId: ref.sessionId });
}
/** Navigation is the only presentation boundary that encodes conversation routes. */
export function useConversationTarget(source: ConversationSourceRef) {
  const params = useGlobalSearchParams<
    RemoteChatRouteParams & TeamChatRouteParams & SshAgentChatRouteParams
  >();
  const pathname = usePathname();
  const local = parseChatRoute(params);
  const remote = parseRemoteChatRoute(params);
  const team = parseTeamChatRoute(params);
  const sshAgent = parseSshAgentChatRoute(params);
  const target =
    source.kind === 'local'
      ? pathname === '/' && local.status === 'ready'
        ? local.target
        : undefined
      : source.kind === 'team'
        ? pathname === '/team' && team.bindingId === source.bindingId
          ? team
          : undefined
        : source.kind === 'ssh-agent'
          ? pathname === '/ssh-agent' && sshAgent.profileId === source.profileId
            ? { sessionId: sshAgent.sessionId, agentId: sshAgent.engineId }
            : undefined
          : pathname === '/remote' && remote.connectionId === source.connectionId
            ? remote
            : undefined;
  return {
    sessionId: target && 'sessionId' in target ? target.sessionId : undefined,
    agentId: target && 'agentId' in target ? target.agentId : undefined,
  };
}
