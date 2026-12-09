import { createOpenAiRealtimeSession } from '@cherrystudio/voice-runtime/adapters';
import {
  VoiceRuntimeError,
  type RealtimeVoiceEvent,
  type SttTranscriptEvent,
} from '@cherrystudio/voice-runtime/contracts';

import { createAgentVoiceBridge } from '../agentVoiceBridge';
import { createCloudSttSession } from '../cloudDictationEngine';
import { createCloudTtsAdapter } from '../cloudSpeechEngine';
import { createNativeDuplexAudioSession } from '../nativeDuplexAudio';
import { createOpenAiWebRtcSession } from '../openAiWebRtcSession';
import { createVoiceCallRuntime } from '../VoiceCallRuntime';

jest.mock('@cherrystudio/voice-runtime/adapters', () => ({
  createOpenAiRealtimeSession: jest.fn(),
}));
jest.mock('../openAiWebRtcSession');
jest.mock('../agentVoiceBridge', () => ({ createAgentVoiceBridge: jest.fn() }));
jest.mock('../cloudDictationEngine', () => ({
  requireCallMicrophone: jest.fn(),
  createVoiceSocket: jest.fn(),
  createVoicePcmDecoder: jest.fn(),
  createCloudSttSession: jest.fn(),
}));
jest.mock('../cloudSpeechEngine', () => ({
  createCloudTtsAdapter: jest.fn(),
  defaultCloudVoice: () => 'marin',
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
    language: () => 'en-US',
  });
  return { ...runtime, release, background: () => background?.() };
}

test('WebRTC owns microphone and routing without opening native duplex audio', async () => {
  const { module, dispose, release } = setup();
  const { session, emit } = mockSession();
  jest.mocked(createOpenAiWebRtcSession).mockReturnValue(session);
  await module.startCall({ mode: 's2s', vendorId: 'openai' });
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

test('cascaded calls duck a backchannel and store the prior turn when speech interrupts it', async () => {
  const { module, dispose } = setup();
  const firstAudio = Promise.withResolvers<void>();
  const synthesis = Promise.withResolvers<void>();
  const flush = jest.fn();
  const setGain = jest.fn();
  const audio = {
    sink: {
      flush,
      setGain,
      write: jest.fn(() => firstAudio.resolve()),
      getPlayedDurationMs: () => 500,
    },
    onPcm: jest.fn(() => jest.fn()),
    onLevel: jest.fn(() => jest.fn()),
    onEvent: jest.fn(() => jest.fn()),
    setMuted: jest.fn(),
    setRoute: jest.fn(),
    stop: jest.fn(),
  };
  jest.mocked(createNativeDuplexAudioSession).mockResolvedValue(audio);
  let sttEvent!: (event: SttTranscriptEvent) => void;
  jest.mocked(createCloudSttSession).mockReturnValue({
    connect: jest.fn(),
    sendPcm: jest.fn(),
    commit: jest.fn(),
    close: jest.fn(),
    subscribe(listener) {
      sttEvent = listener;
      return jest.fn();
    },
  });
  jest.mocked(createCloudTtsAdapter).mockReturnValue({
    async *synthesizeStream() {
      yield { data: new Uint8Array(4800), encoding: 'pcm16', sampleRate: 24000 };
      await synthesis.promise;
    },
  });
  const respond = jest.fn(async function* () {
    yield 'Here is the first sentence.';
  });
  jest.mocked(createAgentVoiceBridge).mockReturnValue({ respond });
  await module.startCall({
    mode: 'cascade',
    stt: { vendorId: 'dashscope' },
    tts: { vendorId: 'openai' },
    agent: { sessionId: 'session' },
  });
  sttEvent({ type: 'final', text: 'Original question' });
  await firstAudio.promise;
  sttEvent({ type: 'partial', text: 'yeah' });
  expect(setGain).toHaveBeenLastCalledWith(0.15);
  sttEvent({ type: 'final', text: 'yeah' });
  expect(setGain).toHaveBeenLastCalledWith(1);
  expect(module.getCallSnapshot().liveUserTranscript).toBe('Original question');
  expect(respond).toHaveBeenCalledTimes(1);

  sttEvent({ type: 'partial', text: 'Stop' });
  expect(flush).toHaveBeenCalledTimes(1);
  expect(module.getCallSnapshot().turns).toEqual([
    expect.objectContaining({
      userText: 'Original question',
      assistantText: 'Here is the first sentence.',
      interrupted: true,
    }),
  ]);
  synthesis.resolve();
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
    await module.startCall({ mode: 's2s', vendorId: 'openai' });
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
