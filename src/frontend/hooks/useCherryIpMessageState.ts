import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { useEffect, useMemo, useState } from 'react';

import { deriveCherryIpStateFromMessage } from '@/frontend/components/Avatar/utils/deriveCherryIpState';
import type { CherryMessagePart, MessageStatus } from '@/shared/data/types/message';

const CHERRY_IP_SUCCESS_HOLD_MS = 3500;

/**
 * Derives live Cherry IP avatar animation state and active flag for a single
 * message, briefly celebrating `success` before settling back to static `idle`.
 */
export function useCherryIpMessageState(
  messageId: string,
  status: MessageStatus,
  parts: readonly CherryMessagePart[] | undefined,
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
    () => deriveCherryIpStateFromMessage(status, parts, completion.justCompleted, isTurnActive),
    [status, parts, completion.justCompleted, isTurnActive],
  );

  return {
    animated: isTurnActive || completion.justCompleted,
    cherryState,
  };
}
