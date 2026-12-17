import type { ConversationMessage } from '@/frontend/appShell/conversation';
import { createLocalConversationProjector } from '@/frontend/features/chat/runtime/localConversationView';
import type { AgentMessageView } from '@/shared/contracts/agent';
import type { RealtimeVoiceCall } from '@/shared/contracts/voice';
import { withCherryMeta } from '@/shared/data/types/uiParts';

import { LIVE_VOICE_MESSAGE_PREFIX, mergeRealtimeVoiceMessages } from '../useRealtimeVoiceMessages';

function persistedVoiceMessage(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  callId: string,
  turnId: string,
): ConversationMessage {
  return {
    key: id,
    state: 'success',
    completeness: 'complete',
    display: {
      id,
      role,
      status: 'success',
      data: {
        partKeys: [`${id}:0`],
        parts: [
          withCherryMeta({ type: 'text', text, state: 'done' }, { voiceTurn: { callId, turnId } }),
        ],
      },
    },
    actions: {},
  };
}

function makeCall(turns: RealtimeVoiceCall['transcript']): RealtimeVoiceCall {
  return {
    id: 'call-1',
    sessionId: 'session-1',
    phase: 'listening',
    startedAt: 1_700_000_000_000,
    muted: false,
    minimized: false,
    route: 'speaker',
    modelName: 'GPT Realtime',
    transcript: turns,
    work: null,
  };
}

test('projects live draft and settled turns while deduplicating persisted rows without dropping repeated utterances', () => {
  const persisted = [
    persistedVoiceMessage('voice:call-1:u1', 'user', '嗯', 'call-1', 'u1'),
    persistedVoiceMessage('voice:call-1:persisted-only', 'user', '嗯', 'call-1', 'persisted-only'),
  ];
  const call = makeCall([
    { id: 'u1', role: 'user', text: '嗯', isDraft: false },
    { id: 'u2', role: 'user', text: '嗯', isDraft: false },
    { id: 'u3', role: 'user', text: '嗯', isDraft: false },
    { id: 'a1', role: 'assistant', text: '我在听', isDraft: true },
  ]);

  const merged = mergeRealtimeVoiceMessages(persisted, call);
  // u1 matches by turnId; u2 consumes the single unmatched persisted "嗯"; u3 and draft a1 remain live.
  expect(merged.map((item) => item.key)).toEqual([
    'voice:call-1:u1',
    'voice:call-1:persisted-only',
    `${LIVE_VOICE_MESSAGE_PREFIX}call-1:u3`,
    `${LIVE_VOICE_MESSAGE_PREFIX}call-1:a1`,
  ]);
  expect(merged.at(-1)?.display).toMatchObject({
    role: 'assistant',
    status: 'pending',
    modelName: 'GPT Realtime',
  });
});

test('local conversation projector hides edit, retry, answerWith, and fork actions on voice-only turns', () => {
  const client = {
    getState: jest.fn(),
    cancelTurn: jest.fn(),
    respondApproval: jest.fn(),
    respondQuestion: jest.fn(),
    retryMessage: jest.fn(),
    editUserMessage: jest.fn(),
    forkSession: jest.fn(),
    deleteTurn: jest.fn(),
    selectMessage: jest.fn(),
  };
  const projector = createLocalConversationProjector({ client, sessionId: 'session-1' });
  const state = {
    activeTurn: null,
    queuedInputs: [],
    liveMessages: [],
    pendingApprovals: [],
    pendingQuestion: null,
    sessionId: 'session-1',
    status: 'ready' as const,
  };
  const voiceAssistant: AgentMessageView = {
    id: 'voice:call-1:a1',
    sessionId: 'session-1',
    turnId: null,
    role: 'assistant',
    status: 'success',
    parts: [
      {
        id: 'voice:call-1:a1:0',
        type: 'text',
        text: 'Realtime spoken reply',
        state: 'done',
        voiceTurn: { callId: 'call-1', turnId: 'a1', modelName: 'GPT Realtime' },
      },
    ],
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
  };
  const voiceUser: AgentMessageView = {
    ...voiceAssistant,
    id: 'voice:call-1:u1',
    role: 'user',
    parts: [
      {
        id: 'voice:call-1:u1:0',
        type: 'text',
        text: 'Realtime spoken prompt',
        state: 'done',
        voiceTurn: { callId: 'call-1', turnId: 'u1' },
      },
    ],
  };

  const projectedAssistant = projector.message(voiceAssistant, state);
  const projectedUser = projector.message(voiceUser, state);

  expect(projectedAssistant.display.modelName).toBe('GPT Realtime');
  expect(projectedAssistant.actions.editAnswer).toBeUndefined();
  expect(projectedAssistant.actions.retry).toBeUndefined();
  expect(projectedAssistant.actions.answerWith).toBeUndefined();
  expect(projectedAssistant.actions.fork).toBeUndefined();
  expect(projectedUser.actions.editQuestion).toBeUndefined();
});
