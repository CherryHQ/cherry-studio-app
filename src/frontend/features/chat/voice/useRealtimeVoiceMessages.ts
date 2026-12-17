import { useMemo, useSyncExternalStore } from 'react';

import type { ConversationMessage } from '@/frontend/appShell/conversation';
import { useBackendModule } from '@/frontend/data';
import type { RealtimeVoiceCall } from '@/shared/contracts/voice';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readVoiceTurnMeta, withCherryMeta } from '@/shared/data/types/uiParts';

export const LIVE_VOICE_MESSAGE_PREFIX = 'voice-live:';

const NOOP_SUBSCRIBE = () => () => {};
const getNullCall = (): RealtimeVoiceCall | null => null;

function selectActiveSessionCall(sessionId: string | undefined) {
  return (call: RealtimeVoiceCall | null): RealtimeVoiceCall | null =>
    sessionId && call && call.phase !== 'closed' && call.sessionId === sessionId ? call : null;
}

/**
 * Pure projection appending active realtime voice turns onto the persisted/live message list
 * until their SQLite rows arrive, deduplicating by `(callId, turnId)` and an unmatched count map.
 */
export function mergeRealtimeVoiceMessages(
  messages: readonly ConversationMessage[],
  call: RealtimeVoiceCall | null,
): readonly ConversationMessage[] {
  if (!call || call.phase === 'closed' || !call.transcript.length) {
    return messages;
  }

  const persistedTurnIds = new Set<string>();
  const persistedByRoleText: { turnId: string; key: string }[] = [];

  for (const message of messages) {
    const parts = message.display.data.parts ?? [];
    for (const part of parts) {
      const meta = readVoiceTurnMeta(part);
      if (!meta || meta.callId !== call.id) continue;
      persistedTurnIds.add(meta.turnId);
      if (part.type === 'text') {
        persistedByRoleText.push({
          turnId: meta.turnId,
          key: `${message.display.role}:${part.text.trim()}`,
        });
      }
    }
  }

  const liveTurnIds = new Set(call.transcript.map((turn) => turn.id));
  const unmatchedPersistedTextCounts = new Map<string, number>();
  for (const entry of persistedByRoleText) {
    if (!liveTurnIds.has(entry.turnId)) {
      unmatchedPersistedTextCounts.set(
        entry.key,
        (unmatchedPersistedTextCounts.get(entry.key) ?? 0) + 1,
      );
    }
  }

  const additions: ConversationMessage[] = [];
  const createdAt = call.startedAt !== null ? new Date(call.startedAt).toISOString() : undefined;

  for (const turn of call.transcript) {
    const text = turn.text.trim();
    if (!text) continue;
    if (persistedTurnIds.has(turn.id)) continue;
    const key = `${turn.role}:${text}`;
    const unmatchedCount = unmatchedPersistedTextCounts.get(key) ?? 0;
    if (unmatchedCount > 0) {
      unmatchedPersistedTextCounts.set(key, unmatchedCount - 1);
      continue;
    }

    const id = `${LIVE_VOICE_MESSAGE_PREFIX}${call.id}:${turn.id}`;
    const part: CherryMessagePart = withCherryMeta(
      {
        type: 'text' as const,
        text,
        state: turn.isDraft ? ('streaming' as const) : ('done' as const),
      },
      {
        voiceTurn: {
          callId: call.id,
          turnId: turn.id,
          ...(turn.role === 'assistant' && call.modelName ? { modelName: call.modelName } : {}),
          ...(turn.interrupted ? { interrupted: true } : {}),
        },
      },
    );

    additions.push({
      key: id,
      state: turn.isDraft ? 'streaming' : 'success',
      completeness: 'complete',
      display: {
        id,
        agentSessionId: call.sessionId,
        ...(createdAt ? { createdAt } : {}),
        role: turn.role,
        status: turn.isDraft && turn.role === 'assistant' ? 'pending' : 'success',
        ...(turn.role === 'assistant' && call.modelName ? { modelName: call.modelName } : {}),
        data: {
          partKeys: [`${id}:0`],
          parts: [part],
        },
      },
      actions: {},
    });
  }

  return additions.length ? [...messages, ...additions] : messages;
}

/**
 * Projects live realtime voice turns directly into the local conversation's message list so
 * speech appears immediately without waiting for persistence and never duplicates persisted rows.
 */
export function useRealtimeVoiceMessages(
  sessionId: string | undefined,
  messages: readonly ConversationMessage[],
  enabled = true,
): readonly ConversationMessage[] {
  const realtime = useBackendModule('voice')?.realtime;
  const selector = useMemo(
    () => selectActiveSessionCall(enabled ? sessionId : undefined),
    [enabled, sessionId],
  );
  const activeCall = useSyncExternalStore(
    realtime ? realtime.subscribe : NOOP_SUBSCRIBE,
    realtime ? () => selector(realtime.getCall()) : getNullCall,
    realtime ? () => selector(realtime.getCall()) : getNullCall,
  );
  return useMemo(() => mergeRealtimeVoiceMessages(messages, activeCall), [activeCall, messages]);
}
