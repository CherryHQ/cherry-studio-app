import type {
  BackgroundReplyLifecycle,
  BackgroundReplyMessage,
  BackgroundReplyTurn,
} from '@/backend/services/backgroundReply/backgroundReplyTypes';
import type {
  SshCodingAgentEngineId,
  SshCodingAgentLifecycleState,
  SshCodingAgentSessionStatus,
} from '@/shared/contracts/sshCodingAgent';

import { getEngineDescriptor } from './engineCatalog';
import type { SessionProjection } from './sessionReducer';

export function isActiveLifecycleState(state: SshCodingAgentLifecycleState): boolean {
  return (
    state === 'starting' ||
    state === 'running' ||
    state === 'awaiting-approval' ||
    state === 'awaiting-input'
  );
}

export function toSessionStatus(
  state: SshCodingAgentLifecycleState,
): SshCodingAgentSessionStatus | undefined {
  switch (state) {
    case 'starting':
    case 'running':
      return 'running';
    case 'awaiting-approval':
    case 'awaiting-input':
    case 'failed':
      return state;
    default:
      return undefined;
  }
}

function toBackgroundReplyMessage(projection: SessionProjection): BackgroundReplyMessage {
  const message = projection.messages.at(-1);
  const parts: BackgroundReplyMessage['parts'] = [];
  if (message?.role !== 'assistant' || message.status !== 'streaming') return { parts };
  for (const part of message.parts) {
    if (part.type !== 'tool') {
      parts.push(part);
      continue;
    }
    // Only active tools affect notifications. Remote inputs and results stay in the transcript.
    const tool = message.tools.find((item) => item.id === part.toolId);
    if (tool?.state !== 'streaming' && tool?.state !== 'input-ready') continue;
    parts.push({
      id: part.id,
      type: 'dynamic-tool',
      toolCallId: tool.id,
      toolName: 'ssh_agent_tool',
      toolRef: { source: 'meta', name: 'ssh_agent_tool' },
      title: tool.title ?? tool.name,
      state: 'running',
    });
  }
  return { parts };
}

export function startBackgroundReplyTurn(input: {
  replies: Pick<BackgroundReplyLifecycle, 'startTurn' | 'clearSession'> | undefined;
  previousTurn: BackgroundReplyTurn | undefined;
  profileId: string;
  profileName: string;
  engineId: SshCodingAgentEngineId;
  sessionId: string;
  promptTitle: string;
  onInterrupt: () => void;
}): BackgroundReplyTurn | undefined {
  if (!input.replies) return undefined;
  input.previousTurn?.retire();
  return input.replies.startTurn({
    sshProfileId: input.profileId,
    agentId: input.engineId,
    agentName: `${getEngineDescriptor(input.engineId).displayName} · ${input.profileName}`,
    sessionId: input.sessionId,
    sessionTitle: input.promptTitle.slice(0, 80),
    onInterrupt: input.onInterrupt,
  });
}

export function syncBackgroundReplyTurn(input: {
  turn: BackgroundReplyTurn | undefined;
  projection: SessionProjection;
  previousState: SshCodingAgentLifecycleState;
  onApprovalDecision: (interactionId: string, decision: 'approve' | 'deny') => Promise<void>;
  onFinish: (outcome: 'completed' | 'failed' | 'cancelled') => void;
}): void {
  const { turn, projection, previousState } = input;
  if (!turn) return;
  const message = toBackgroundReplyMessage(projection);
  const pending = projection.pendingInteractions[0];
  if (pending) {
    if (pending.kind === 'approval') {
      turn.setInteraction({
        kind: 'approval',
        id: pending.id,
        title: pending.title,
        respond: (decision) => input.onApprovalDecision(pending.id, decision),
      });
      turn.awaitApproval(message, undefined, pending.id);
    } else {
      turn.setInteraction(undefined);
      turn.awaitApproval(message, 'question', pending.id);
    }
    return;
  }

  turn.setInteraction(undefined);
  if (projection.state === 'running' || projection.state === 'starting') {
    turn.update(message);
    return;
  }
  if (isActiveLifecycleState(previousState)) {
    input.onFinish(
      projection.state === 'failed'
        ? 'failed'
        : projection.state === 'stopped'
          ? 'cancelled'
          : 'completed',
    );
  }
}
