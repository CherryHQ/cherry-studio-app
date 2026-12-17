import { memo } from 'react';

import type { MessageListItem } from '@/frontend/components/Message';

import { SwarmCapsuleCard } from './SwarmCapsuleCard';

const SWARM_TOOL_NAMES = new Set([
  'swarm_create',
  'swarm_spawn',
  'swarm_post',
  'swarm_status',
  'swarm_complete',
  'swarm_stop',
]);

/**
 * Pure check detecting whether an assistant transcript row executed any `swarm_*` tool.
 * Keeps non-Swarm rows completely free of Swarm subscriptions or extra renders.
 */
export function hasSwarmToolPart(message: MessageListItem): boolean {
  if (message.role !== 'assistant') return false;
  const parts = message.data.parts;
  if (!parts || parts.length === 0) return false;
  return parts.some((part) => {
    if (part.type === 'dynamic-tool') {
      return SWARM_TOOL_NAMES.has(part.toolName);
    }
    if (part.type.startsWith('tool-')) {
      return SWARM_TOOL_NAMES.has(part.type.slice('tool-'.length));
    }
    return false;
  });
}

/**
 * Compact inline Swarm entry card rendered inside Swarm-producing assistant messages.
 * Tapping opens the conversation's single Swarm Workbench directly on the Honeycomb Stage tab.
 */
export const SwarmMessageCard = memo(function SwarmMessageCard() {
  return <SwarmCapsuleCard testID="chat-swarm-message-card" variant="inline" />;
});
