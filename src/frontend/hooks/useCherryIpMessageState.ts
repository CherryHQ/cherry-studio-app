import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { useEffect, useMemo, useState } from 'react';

import type { ConversationSnapshot } from '@/frontend/appShell/conversation';
import { deriveCherryIpStateFromMessage } from '@/frontend/components/Avatar/utils/deriveCherryIpState';
import { isToolMessagePart } from '@/frontend/components/Message/parts/tools/toolPartState';
import type { CherryMessagePart, MessageStatus } from '@/shared/data/types/message';

const CHERRY_IP_SUCCESS_HOLD_MS = 3500;

function isWaitingExecutionState(state: ConversationSnapshot['executions'][number]['state']) {
  return state === 'awaiting-input' || state === 'awaiting-approval';
}

/**
 * Determines whether a live assistant message is paused on a pending interaction
 * or awaiting execution state, avoiding cross-talk across parallel or historic turns.
 */
export function isAssistantMessageWaiting(
  message: { id: string; status: MessageStatus; parts?: readonly CherryMessagePart[] } | undefined,
  snapshot: Pick<ConversationSnapshot, 'executions' | 'interactions' | 'liveMessages'>,
): boolean {
  if (!message || message.status !== 'pending') return false;
  const toolCallIds = new Set(
    (message.parts ?? []).flatMap((part) => (isToolMessagePart(part) ? [part.toolCallId] : [])),
  );
  if (
    toolCallIds.size > 0 &&
    snapshot.interactions.some(
      (interaction) => interaction.state === 'pending' && toolCallIds.has(interaction.id),
    )
  ) {
    return true;
  }
  const hasExecutionAttribution = snapshot.executions.some(
    (execution) => execution.assistantMessageId !== undefined,
  );
  if (hasExecutionAttribution) {
    const owned = snapshot.executions.find(
      (execution) => execution.assistantMessageId === message.id,
    );
    return owned ? isWaitingExecutionState(owned.state) : false;
  }
  const liveAssistants = snapshot.liveMessages.filter(
    (entry) => entry.display.role === 'assistant',
  );
  if (
    liveAssistants.length !== 1 ||
    liveAssistants[0]?.display.id !== message.id ||
    snapshot.executions.length === 0
  ) {
    return false;
  }
  return snapshot.executions.every((execution) => isWaitingExecutionState(execution.state));
}

/**
 * Derives live Cherry IP avatar animation state and active flag for a single
 * message, briefly celebrating `success` before settling back to static `idle`.
 */
export function useCherryIpMessageState(
  messageId: string,
  status: MessageStatus,
  parts: readonly CherryMessagePart[] | undefined,
  executionWaiting = false,
): { animated: boolean; cherryState: CherryIpState } {
  const isTurnActive = status === 'pending';
  const [completion, setCompletion] = useState(() => ({
    id: messageId,
    justCompleted: false,
    wasActive: isTurnActive,
  }));

  if (completion.id !== messageId) {
    setCompletion({
      id: messageId,
      justCompleted: false,
      wasActive: isTurnActive,
    });
  } else if (completion.wasActive && !isTurnActive) {
    setCompletion({
      id: messageId,
      justCompleted: status === 'success',
      wasActive: false,
    });
  } else if (!completion.wasActive && isTurnActive) {
    setCompletion({
      id: messageId,
      justCompleted: false,
      wasActive: true,
    });
  }

  useEffect(() => {
    if (!completion.justCompleted) return;
    const timer = setTimeout(() => {
      setCompletion((current) =>
        current.justCompleted ? { ...current, justCompleted: false } : current,
      );
    }, CHERRY_IP_SUCCESS_HOLD_MS);
    return () => clearTimeout(timer);
  }, [completion.justCompleted, messageId]);

  const cherryState = useMemo(
    () =>
      deriveCherryIpStateFromMessage(
        status,
        parts,
        completion.justCompleted,
        isTurnActive,
        executionWaiting,
      ),
    [status, parts, completion.justCompleted, isTurnActive, executionWaiting],
  );

  return {
    animated: isTurnActive || completion.justCompleted,
    cherryState,
  };
}
