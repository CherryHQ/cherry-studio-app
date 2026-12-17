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

export function toBackgroundReplyMessage(projection: SessionProjection): BackgroundReplyMessage {
  let latestAssistant: SessionProjection['messages'][number] | undefined;
  for (let index = projection.messages.length - 1; index >= 0; index -= 1) {
    if (projection.messages[index].role === 'assistant') {
      latestAssistant = projection.messages[index];
      break;
    }
  }
  if (!latestAssistant) return { parts: [] };
  const parts: BackgroundReplyMessage['parts'] = latestAssistant.parts.flatMap((part) => {
    if (part.type === 'text') return [{ type: 'text' as const, text: part.text }];
    if (part.type === 'reasoning') return [{ type: 'reasoning' as const, text: part.text }];
    const tool = latestAssistant.tools.find((item) => item.id === part.toolId);
    if (!tool) return [];
    return [
      {
        type: 'dynamic-tool' as const,
        toolName: tool.name,
        toolCallId: tool.id,
        state:
          tool.state === 'failed'
            ? ('output-error' as const)
            : tool.state === 'completed'
              ? ('output-available' as const)
              : ('input-available' as const),
        input: tool.input,
        ...(tool.state === 'failed'
          ? { errorText: tool.errorText ?? '' }
          : tool.state === 'completed'
            ? { output: tool.output }
            : {}),
      },
    ];
  });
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
