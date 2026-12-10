import {
  createGeminiLiveSession,
  createOpenAiRealtimeSession,
} from '@cherrystudio/voice-runtime/adapters';
import { VoiceRuntimeError, type RealtimeVoiceEvent } from '@cherrystudio/voice-runtime/contracts';

import { createNativeDuplexAudioSession } from '../nativeDuplexAudio';
import { createOpenAiWebRtcSession } from '../openAiWebRtcSession';
import { createVoiceCallRuntime } from '../VoiceCallRuntime';

jest.mock('@cherrystudio/voice-runtime/adapters', () => ({
  createGeminiLiveSession: jest.fn(),
  createOpenAiRealtimeSession: jest.fn(),
}));
jest.mock('../openAiWebRtcSession');
jest.mock('../agentVoiceBridge', () => ({ createAgentVoiceBridge: jest.fn() }));
jest.mock('../cloudDictationEngine', () => ({
  requireCallMicrophone: jest.fn(),
  createVoiceSocket: jest.fn(),
  createVoicePcmDecoder: jest.fn(),
}));
jest.mock('../nativeDuplexAudio', () => ({
  createNativeDuplexAudioSession: jest.fn(),
  isNativeDuplexAudioAvailable: () => true,
}));
jest.mock('../voiceAccountResolver', () => ({
  ...jest.requireActual('../voiceAccountResolver'),
  voiceAccountResolver: { requireVoiceCredential: jest.fn(async () => ({ apiKey: 'voice-key' })) },
}));

function mockSession() {
  let receive: ((event: RealtimeVoiceEvent) => void) | undefined;
  const emit = (event: RealtimeVoiceEvent) => receive?.(event);
  const session = {
    connect: jest.fn(async (_signal?: AbortSignal) => emit({ type: 'phase', phase: 'listening' })),
    sendAudio: jest.fn(),
    sendText: jest.fn(),
    interrupt: jest.fn(),
    submitToolResult: jest.fn(),
    setMuted: jest.fn(),
    setRoute: jest.fn(),
    onLevel: jest.fn(() => jest.fn()),
    close: jest.fn(async () => undefined),
    subscribe: jest.fn((listener: (event: RealtimeVoiceEvent) => void) => {
      receive = listener;
      return () => {
        receive = undefined;
      };
    }),
  };
  return { session, emit };
}

function setup() {
  jest.clearAllMocks();
  const release = jest.fn();
  let background: (() => void) | undefined;
  const runtime = createVoiceCallRuntime({
    permissions: {
      runWithSystemPrompt: async (operation) => operation(),
      isPresentingSystemPrompt: () => false,
    },
    resolveAgent: jest.fn(),
    acquireCall: async () => release,
    onBackground: (listener) => {
      background = listener;
      return jest.fn();
    },
    isBackgrounded: () => false,
  });
  return { ...runtime, release, background: () => background?.() };
}

test('WebRTC owns microphone and routing without opening native duplex audio', async () => {
  const { module, dispose, release } = setup();
  const { session, emit } = mockSession();
  jest.mocked(createOpenAiWebRtcSession).mockReturnValue(session);
  await module.startCall({ vendorId: 'openai' });
  expect(createNativeDuplexAudioSession).not.toHaveBeenCalled();
  await module.setCallMuted(true);
  await module.setCallRoute('earpiece');
  expect(session.setMuted).toHaveBeenLastCalledWith(true);
  expect(session.setRoute).toHaveBeenLastCalledWith('earpiece');
  const listening = module.getCallSnapshot();
  emit({ type: 'user_transcript', text: 'Hello', final: true });
  emit({ type: 'assistant_transcript', delta: 'Hi', fullText: 'Hi', final: true });
  emit({ type: 'turn_complete' });
  expect(module.getCallSnapshot().turns).toEqual([
    expect.objectContaining({ userText: 'Hello', assistantText: 'Hi' }),
  ]);
  expect(listening.turns).toEqual([]);
  await Promise.all([module.stopCall(), module.stopCall()]);
  expect(module.getCallSnapshot()).toMatchObject({
    phase: 'closed',
    muted: true,
    route: 'earpiece',
  });
  expect(session.close).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(1);
  await dispose();
});

test('flushes native PCM playback and stores an interrupted turn on S2S barge-in', async () => {
  const { module, dispose } = setup();
  const { session, emit } = mockSession();
  jest.mocked(createGeminiLiveSession).mockReturnValue(session);
  const flushed = Promise.withResolvers<void>();
  const wrote = Promise.withResolvers<void>();
  const audio = {
    sink: {
      flush: jest.fn(() => flushed.resolve()),
      setGain: jest.fn(),
      write: jest.fn(() => wrote.resolve()),
    },
    onPcm: jest.fn(() => jest.fn()),
    onLevel: jest.fn(() => jest.fn()),
    onEvent: jest.fn(() => jest.fn()),
    setMuted: jest.fn(),
    setRoute: jest.fn(),
    stop: jest.fn(async () => undefined),
  };
  jest.mocked(createNativeDuplexAudioSession).mockResolvedValueOnce(audio);

  await module.startCall({ vendorId: 'gemini' });
  emit({ type: 'user_transcript', text: 'Original question', final: true });
  emit({ type: 'phase', phase: 'speaking' });
  emit({
    type: 'audio',
    chunk: { data: new Uint8Array([1, 2]), encoding: 'pcm16', sampleRate: 24000 },
  });
  emit({
    type: 'assistant_transcript',
    delta: 'Here is the start.',
    fullText: 'Here is the start.',
    final: false,
  });
  await wrote.promise;

  module.interruptCall();
  expect(session.interrupt).toHaveBeenCalledTimes(1);
  emit({ type: 'barge_in', stage: 'confirmed' });
  await flushed.promise;
  expect(module.getCallSnapshot().turns).toEqual([
    expect.objectContaining({
      userText: 'Original question',
      assistantText: 'Here is the start.',
      interrupted: true,
    }),
  ]);
  await dispose();
});

test.each(['negotiation', 'active call'] as const)(
  'releases WebRTC after a failure during %s before opening the PCM fallback',
  async (when) => {
    const { module, dispose, background, release } = setup();
    const { session: rtc, emit } = mockSession();
    const networkError = new VoiceRuntimeError('network', 'WebRTC connection lost');
    if (when === 'negotiation') rtc.connect.mockRejectedValueOnce(networkError);
    jest.mocked(createOpenAiWebRtcSession).mockReturnValue(rtc);
    const ws = mockSession().session;
    jest.mocked(createOpenAiRealtimeSession).mockReturnValue(ws);
    const fallbackReady = Promise.withResolvers<void>();
    const unsubscribe = module.subscribeCall(() => {
      if (ws.connect.mock.calls.length && module.getCallSnapshot().phase === 'listening') {
        fallbackReady.resolve();
      }
    });
    const audio = {
      sink: { write: jest.fn(), flush: jest.fn() },
      setMuted: jest.fn(),
      setRoute: jest.fn(),
      onPcm: jest.fn(() => jest.fn()),
      onLevel: jest.fn(() => jest.fn()),
      onEvent: jest.fn(() => jest.fn()),
      stop: jest.fn(async () => undefined),
    };
    jest.mocked(createNativeDuplexAudioSession).mockImplementationOnce(async () => {
      expect(rtc.close).toHaveBeenCalledTimes(1);
      return audio;
    });
    await module.startCall({ vendorId: 'openai' });
    if (when === 'active call') emit({ type: 'error', error: networkError });
    await fallbackReady.promise;
    unsubscribe();
    expect(module.getCallSnapshot().phase).toBe('listening');
    expect(createNativeDuplexAudioSession).toHaveBeenCalledWith(
      expect.objectContaining({ playbackSampleRate: 24000 }),
    );
    background();
    await dispose();
    expect(audio.stop).toHaveBeenCalledTimes(1);
    expect(ws.close).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(module.getCallSnapshot().phase).toBe('closed');
  },
);
