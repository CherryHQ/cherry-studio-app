import {
  VoiceRuntimeError,
  type RealtimeVoiceEvent,
  type RealtimeVoiceSession,
} from '@cherrystudio/voice-runtime/contracts';

import type { AgentEvent, AgentProtocol } from '@/shared/contracts/agent';

import type { NativeDuplexAudioSession } from '../nativeDuplexAudio';
import { createRealtimeVoiceController, voiceTurnMessageId } from '../realtimeVoiceController';
import { createVoiceRuntime } from '../VoiceRuntime';

jest.mock('react-native-quick-base64', () => jest.requireActual('base64-js'));

function fixture(vendor: 'openai' | 'gemini' | 'volcengine' = 'gemini') {
  let onProvider: (event: RealtimeVoiceEvent) => void = () => {};
  const close = jest.fn(async () => undefined);
  const session: RealtimeVoiceSession = {
    connect: jest.fn(async () => onProvider({ type: 'phase', phase: 'listening' })),
    sendAudio: jest.fn(),
    sendText: jest.fn(),
    interrupt: jest.fn(),
    submitToolResult: jest.fn(),
    close,
    subscribe(listener) {
      onProvider = listener;
      return () => {
        onProvider = () => {};
      };
    },
  };
  let onPcm: (value: string) => void = () => {};
  let onLevel: (value: number) => void = () => {};
  const stop = jest.fn(async () => undefined);
  const audio: NativeDuplexAudioSession = {
    sink: {
      write: jest.fn(),
      flush: jest.fn(),
      finish: jest.fn(),
      getPlayedDurationMs: () => 360,
    },
    onPcm(listener) {
      onPcm = listener;
      return () => {
        onPcm = () => {};
      };
    },
    onLevel(listener) {
      onLevel = listener;
      return () => {
        onLevel = () => {};
      };
    },
    onEvent: () => () => {},
    setMuted: jest.fn(async () => undefined),
    setRoute: jest.fn(async () => undefined),
    stop,
  };
  let onAgent: (event: AgentEvent) => void = () => {};
  const unsubscribe = jest.fn();
  const agent = {
    submitMessage: jest.fn<
      ReturnType<AgentProtocol['submitMessage']>,
      Parameters<AgentProtocol['submitMessage']>
    >(async () => ({ turnId: 'work', userMessageId: 'question', assistantMessageId: 'answer' })),
    steerQueuedInput: jest.fn(async () => 'accepted' as const),
    cancelTurn: jest.fn(async () => undefined),
    getSessionStatus: () => null,
    observeSession: jest.fn(async (_sessionId: string, listener: (event: AgentEvent) => void) => {
      onAgent = listener;
      return {
        snapshot: {} as Awaited<ReturnType<AgentProtocol['observeSession']>>['snapshot'],
        unsubscribe,
      };
    }),
    recordVoiceTurn: jest
      .fn<
        ReturnType<AgentProtocol['recordVoiceTurn']>,
        Parameters<AgentProtocol['recordVoiceTurn']>
      >()
      .mockImplementation(async ({ messageId }) => ({ id: messageId }) as never),
  };
  let background!: () => void;
  const runtime = createVoiceRuntime({
    engines: { dictation: {}, speech: {}, transcription: {} },
    preference: { get: async () => null },
    playbackRate: { get: () => 1, subscribe: () => () => {} },
    language: () => 'en-US',
    dictationLanguage: () => 'en-US',
    onBackground(handler) {
      background = handler;
      return () => {};
    },
  });
  const openAudio = jest.fn(async () => audio);
  const createSession = jest.fn((_selection) => session);
  const realtime = createRealtimeVoiceController({
    claim: runtime.claimRealtime,
    resolveSelection: async () => ({
      vendor,
      credential: {},
      modelId: 'model',
      route: 'earpiece',
      delegate: true,
      voiceId: '',
    }),
    resolveSessionContext: async () => ({
      agentName: 'Cherry Helper',
      agentInstructions: 'Be concise.',
      sessionTitle: 'Voice Test',
      workspace: { name: 'Workspace', files: ['notes.md'] },
    }),
    requestMicrophone: async () => {},
    getAgent: () => agent,
    openAudio,
    createSession,
  });

  return {
    realtime,
    agent,
    session,
    audio,
    openAudio,
    createSession,
    runtime,
    unsubscribe,
    stop,
    close,
    background: () => background(),
    emit: (event: RealtimeVoiceEvent) => onProvider(event),
    pcm: (value: string) => onPcm(value),
    level: (value: number) => onLevel(value),
    terminal: () =>
      onAgent({
        type: 'turn.updated',
        turn: {
          id: 'work',
          sessionId: 'session',
          status: 'completed',
          assistantMessageId: 'answer',
          error: null,
          startedAt: new Date(0).toISOString(),
          endedAt: new Date(1).toISOString(),
        },
      }),
  };
}

test('captures PCM, plays PCM, flushes immediately on interrupt, and saves text on background', async () => {
  const f = fixture();
  await f.realtime.start('session');
  const callId = f.realtime.getCall()?.id;
  const levels = jest.fn();
  f.realtime.subscribeLevels(levels);
  expect(f.openAudio).toHaveBeenCalledWith(
    expect.objectContaining({ playbackSampleRate: 24000, route: 'earpiece' }),
  );
  f.pcm('AQACAA==');
  expect(f.session.sendAudio).toHaveBeenCalledWith(new Uint8Array([1, 0, 2, 0]));
  f.level(0.5);
  await f.realtime.setMuted(true);
  f.pcm('AQACAA==');
  expect(f.session.sendAudio).toHaveBeenCalledTimes(1);
  expect(f.realtime.getLevels().input).toBe(0);
  await f.realtime.setMuted(false);
  await f.realtime.setRoute('speaker');
  f.level(0.25);
  f.emit({ type: 'user_transcript', text: 'Question', final: false });
  const draftId = f.realtime.getCall()?.transcript[0]?.id;
  f.emit({ type: 'user_transcript', text: 'Question?', final: true });
  f.emit({ type: 'assistant_transcript', delta: 'An answer', fullText: 'An answer', final: false });
  f.emit({ type: 'phase', phase: 'speaking' });
  f.emit({
    type: 'audio',
    chunk: { data: new Uint8Array([0, 32, 0, 32]), encoding: 'pcm16', sampleRate: 24000 },
  });
  await Promise.resolve();
  expect(levels).toHaveBeenLastCalledWith({ input: 0.25, output: 0.25 });
  expect(f.audio.sink.write).toHaveBeenCalledTimes(1);
  await f.realtime.interrupt();
  expect(f.session.interrupt).toHaveBeenCalledWith(360);
  expect(f.audio.sink.flush).toHaveBeenCalledTimes(1);
  expect(f.realtime.getLevels().output).toBe(0);

  f.background();
  await f.realtime.end();
  expect(f.close).toHaveBeenCalledTimes(1);
  expect(f.stop).toHaveBeenCalledTimes(1);
  expect(f.createSession).toHaveBeenCalledWith(
    expect.objectContaining({
      context: expect.objectContaining({
        agentName: 'Cherry Helper',
        sessionTitle: 'Voice Test',
      }),
    }),
    expect.any(Object),
  );
  expect(f.agent.recordVoiceTurn).toHaveBeenCalledWith({
    sessionId: 'session',
    messageId: voiceTurnMessageId(callId!, draftId!),
    callId: callId!,
    turnId: draftId!,
    role: 'user',
    text: 'Question?',
  });
  expect(f.agent.recordVoiceTurn).toHaveBeenCalledWith(
    expect.objectContaining({
      sessionId: 'session',
      callId: callId!,
      role: 'assistant',
      text: 'An answer',
      interrupted: true,
      modelName: 'model',
    }),
  );
  expect(f.realtime.getCall()).toMatchObject({ phase: 'closed' });
  f.realtime.dismiss();
  expect(f.realtime.getCall()).toBeNull();
  expect(f.runtime.module.getActivity()).toEqual({ kind: 'idle' });
});

test('flushes voice turns and acknowledgment before submit_work, supports steering and cancellation, and forwards terminal status', async () => {
  const f = fixture('openai');
  const order: string[] = [];
  f.agent.recordVoiceTurn.mockImplementation(async (input) => {
    order.push(`voice:${input.role}:${input.text}`);
    return { id: input.messageId } as never;
  });
  f.agent.submitMessage.mockImplementation(async (input) => {
    order.push(`submit:${input.parts[0]?.type === 'text' ? input.parts[0].text : ''}`);
    return { turnId: 'work', userMessageId: 'question', assistantMessageId: 'answer' };
  });
  await f.realtime.start('session');
  f.emit({ type: 'user_transcript', text: 'Check the repo files', final: true });
  f.emit({ type: 'phase', phase: 'thinking' });
  f.emit({
    type: 'tool_call',
    call: {
      callId: 'submit',
      name: 'submit_work',
      argumentsJson:
        '{"instruction":"Inspect the repository files","acknowledgment":"Sure, checking the repo now.","mode":"steer"}',
    },
  });
  f.emit({ type: 'turn_complete' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(order).toEqual([
    'voice:user:Check the repo files',
    'voice:assistant:Sure, checking the repo now.',
    'submit:Inspect the repository files',
  ]);
  expect(f.agent.submitMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      sessionId: 'session',
      parts: [{ type: 'text', text: 'Inspect the repository files' }],
    }),
  );
  expect(f.agent.steerQueuedInput).toHaveBeenCalledWith({ sessionId: 'session', turnId: 'work' });
  expect(f.session.submitToolResult).toHaveBeenCalledWith(
    'submit',
    '{"turnId":"work","status":"queued"}',
  );

  f.emit({
    type: 'tool_call',
    call: { callId: 'status', name: 'get_work_status', argumentsJson: '{}' },
  });
  f.emit({ type: 'turn_complete' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(f.session.submitToolResult).toHaveBeenCalledWith(
    'status',
    '{"turnId":"work","status":"queued"}',
  );
  f.emit({ type: 'tool_call', call: { callId: 'stop', name: 'stop_work', argumentsJson: '{}' } });
  f.emit({ type: 'turn_complete' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(f.agent.cancelTurn).toHaveBeenCalledWith({ sessionId: 'session', turnId: 'work' });
  f.terminal();
  f.emit({ type: 'turn_complete' });
  expect(f.session.sendText).toHaveBeenCalledWith(
    '[Agent work update] {"turnId":"work","status":"completed"}',
  );
  expect(f.realtime.getCall()?.work?.status).toBe('completed');
  await f.realtime.end();
  expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  expect(f.agent.cancelTurn).toHaveBeenCalledTimes(1);
});

test('reports failed persistence on unexpected disconnect and reconnects with a fresh transport', async () => {
  const f = fixture('volcengine');
  f.agent.recordVoiceTurn.mockRejectedValueOnce(new Error('DB unavailable'));
  await f.realtime.start('session');
  expect(f.createSession).toHaveBeenCalledWith(
    expect.objectContaining({ delegate: false }),
    expect.any(Object),
  );
  f.emit({ type: 'user_transcript', text: 'Partial', final: false });
  f.emit({ type: 'error', error: new VoiceRuntimeError('network', 'Disconnected') });
  await f.realtime.end();
  expect(f.realtime.getCall()).toMatchObject({
    phase: 'closed',
    persistFailed: true,
    error: 'failed',
  });
  await f.realtime.reconnect();
  expect(f.openAudio).toHaveBeenCalledTimes(2);
  f.realtime.setMinimized(true);
  expect(f.realtime.getCall()?.minimized).toBe(true);
  f.realtime.setMinimized(false);
  expect(f.realtime.getCall()?.minimized).toBe(false);
  await f.realtime.sendToSession('Continue after the call');
  await f.realtime.end();
  expect(f.agent.cancelTurn).not.toHaveBeenCalled();
  expect(f.agent.recordVoiceTurn).toHaveBeenCalledTimes(1);
});
