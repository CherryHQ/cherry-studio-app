import type { CherryIpState } from '@cherrystudio/cherry-avatar';

import type { CherryMessagePart, MessageStatus } from '@/shared/data/types/message';

const SEARCH_TOOL_PATTERN =
  /search|retriev|knowledge|fetch|browse|grep|glob|read|lookup|web|memory|find|list/i;

/**
 * Mobile adapter mapping a message's status, activity state, and parts
 * to a semantic `CherryIpState`.
 */
export function deriveCherryIpStateFromMessage(
  status: MessageStatus | undefined,
  parts: readonly CherryMessagePart[] | undefined,
  justCompleted = false,
  isProcessing = false,
): CherryIpState {
  const list = parts ?? [];
  const isLive = isProcessing || status === 'pending';

  if (!isLive) {
    if (status === 'error') return 'error';
    if (status === 'paused') return 'paused';
    if (status === 'success') return justCompleted ? 'success' : 'idle';
    return 'idle';
  }

  for (let i = list.length - 1; i >= 0; i -= 1) {
    const part = list[i] as {
      type?: unknown;
      state?: unknown;
      data?: unknown;
    };
    const type = typeof part.type === 'string' ? part.type : '';
    if (part.state === 'approval-requested') return 'paused';
    if (type === 'data-permission-request' || type === 'data-ask-user-question') {
      const data =
        typeof part.data === 'object' && part.data !== null
          ? (part.data as { status?: unknown })
          : undefined;
      if (!data?.status || data.status === 'pending') return 'paused';
    }
  }

  for (let i = list.length - 1; i >= 0; i -= 1) {
    const part = list[i] as {
      type?: unknown;
      state?: unknown;
      toolName?: unknown;
      text?: unknown;
    };
    const type = typeof part.type === 'string' ? part.type : '';

    if (type === 'data-error') return 'error';
    if (type === 'reasoning') {
      return part.state === 'done' ? 'running' : 'thinking';
    }
    if (type === 'data-websearch' || type === 'data-knowledge' || type === 'data-citation') {
      return 'searching';
    }
    if (type.startsWith('tool-') || type === 'dynamic-tool') {
      const toolName =
        typeof part.toolName === 'string'
          ? part.toolName
          : type.startsWith('tool-')
            ? type.slice(5)
            : '';
      if (part.state === 'output-error') return 'error';
      if (SEARCH_TOOL_PATTERN.test(toolName)) return 'searching';
      return 'running';
    }
    if (type === 'text') {
      const text = typeof part.text === 'string' ? part.text : '';
      return text.trim().length > 0 ? 'running' : 'thinking';
    }
  }

  return 'thinking';
}
