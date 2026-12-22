import type { CherryIpState } from '@cherrystudio/cherry-avatar';

import {
  getBuiltInToolLookupName,
  getToolName,
  isToolMessagePart,
} from '@/frontend/components/Message/parts/tools/toolPartState';
import type { CherryMessagePart, MessageStatus } from '@/shared/data/types/message';

const SEARCH_TOOL_PATTERN =
  /search|retriev|knowledge|fetch|browse|grep|glob|read|lookup|web|memory|find|list/i;

/**
 * Mobile adapter mapping a message's status, streaming parts, and optional
 * conversation execution-wait signal to a semantic `CherryIpState`.
 */
export function deriveCherryIpStateFromMessage(
  status: MessageStatus | undefined,
  parts: readonly CherryMessagePart[] | undefined,
  justCompleted = false,
  isProcessing = false,
  executionWaiting = false,
): CherryIpState {
  const list = parts ?? [];
  const isLive = isProcessing || status === 'pending';

  if (!isLive) {
    if (status === 'error') return 'error';
    if (status === 'paused') return 'paused';
    if (status === 'success') return justCompleted ? 'success' : 'idle';
    return 'idle';
  }

  if (executionWaiting) return 'paused';

  for (let i = list.length - 1; i >= 0; i -= 1) {
    const part = list[i];
    if (isToolMessagePart(part) && part.state === 'approval-requested') return 'paused';
  }

  for (let i = list.length - 1; i >= 0; i -= 1) {
    const part = list[i];
    if (part.type === 'data-error') return 'error';
    if (part.type === 'reasoning') {
      return part.state === 'done' ? 'running' : 'thinking';
    }
    if (isToolMessagePart(part)) {
      if (part.state === 'output-error') return 'error';
      const toolName = getBuiltInToolLookupName(part) ?? getToolName(part);
      if (SEARCH_TOOL_PATTERN.test(toolName)) return 'searching';
      return 'running';
    }
    if (part.type === 'text') {
      return part.text.trim().length > 0 ? 'running' : 'thinking';
    }
  }

  return 'thinking';
}
