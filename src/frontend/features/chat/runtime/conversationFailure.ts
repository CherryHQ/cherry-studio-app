import type { ConversationFailure } from '@/frontend/appShell/conversation';

export class ConversationActionError extends Error {
  constructor(readonly failure: ConversationFailure) {
    super(failure.code);
    this.name = 'ConversationActionError';
  }
}

const AGENT_NO_MODEL_PATTERN =
  /\bno model\b|\bmodel\s+(?:is\s+)?not\s+(?:configured|selected|set)\b/i;

export function isAgentModelMissingFailure(failure?: ConversationFailure): boolean {
  if (failure?.code !== 'target-unavailable') return false;
  const message = failure.detail?.message;
  return typeof message === 'string' && AGENT_NO_MODEL_PATTERN.test(message);
}

export function conversationFailureKey(failure: ConversationFailure) {
  switch (failure.code) {
    case 'model-unavailable':
      return 'settings.model.unavailable';
    case 'target-unavailable':
      return isAgentModelMissingFailure(failure)
        ? 'remoteAgent.agentNoModelRequired'
        : 'remoteAgent.targetUnavailable';
    case 'conflict':
    case 'version-expired':
      return 'remoteAgent.actionConflict';
    case 'not-found':
      return 'remoteAgent.targetNotFound';
    case 'not-authorized':
    case 'needs-repair':
    case 'retired':
      return 'remoteAgent.pairAgain';
    case 'offline':
      return 'remoteAgent.disconnected';
    case 'upgrade-required':
      return 'remoteAgent.upgradeRequired';
    default:
      return 'remoteAgent.responseError';
  }
}
