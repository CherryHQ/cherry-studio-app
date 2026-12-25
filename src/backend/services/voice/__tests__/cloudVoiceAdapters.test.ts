import type { SpeechPlaybackRate } from '@/shared/contracts/voice';
import {
  createUniqueModelId,
  ENDPOINT_TYPE,
  MODEL_CAPABILITY,
  type Model,
} from '@/shared/data/types/model';
import { DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { getVoiceInput, type VoiceRecordingResult } from '../../../../../modules/voice-input';
import { createCloudVoiceAdapters } from '../cloudVoiceAdapters';
import type { SpeechPlaybackControls } from '../engines';

jest.mock('../../../../../modules/voice-input', () => ({ getVoiceInput: jest.fn() }));
const mockCreatePlayer = jest.fn();
jest.mock('expo-audio', () => ({
  createAudioPlayer: () => mockCreatePlayer(),
  getRecordingPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  requestRecordingPermissionsAsync: jest.fn(),
}));
jest.mock('../audioSession', () => ({
  voiceAudioSession: { acquire: async () => async () => {}, playback: async () => {} },
}));
const mockDelete = jest.fn();
const mockWrite = jest.fn();
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    uri = 'file:///cache/speech.wav';
    bytes() {
      return Promise.resolve(new Uint8Array([1, 2, 3, 4]));
    }
    writeSync(bytes: Uint8Array) {
      mockWrite(bytes);
    }
    delete() {
      mockDelete();
    }
  },
  Paths: { cache: 'file:///cache' },
}));

const permissions = {
  runWithSystemPrompt: <T>(operation: () => Promise<T>) => operation(),
  isPresentingSystemPrompt: () => false,
};

function setup(
  capability: (typeof MODEL_CAPABILITY)[keyof typeof MODEL_CAPABILITY],
  apiModelId: string,
  presetProviderId = 'openai',
  providerOverrides: Partial<Provider> = {},
) {
  const provider: Provider = {
    id: 'provider-copy',
    name: 'Provider copy',
    presetProviderId,
    isEnabled: true,
    apiFeatures: DEFAULT_API_FEATURES,
    apiKeys: [{ id: 'key', isEnabled: true }],
    authType: 'api-key',
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    endpointConfigs: {
      [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://provider.example/v1' },
      [ENDPOINT_TYPE.OPENAI_AUDIO_TRANSCRIPTION]: { baseUrl: 'https://audio.example/stt/v1' },
    },
    settings: { extraHeaders: { 'X-Project': 'project' } },
    ...providerOverrides,
  };
  const model: Model = {
    id: createUniqueModelId(provider.id, 'local-alias'),
    modelId: 'local-alias',
    apiModelId,
    providerId: provider.id,
    name: 'Test model',
    capabilities: [capability],
    isEnabled: true,
    isHidden: false,
    supportsStreaming: true,
  };
  const getRotatedApiKey = jest.fn(async () => 'selected-key');
  const fetch = jest.fn<ReturnType<typeof global.fetch>, Parameters<typeof global.fetch>>();
  const speechVoiceId = jest.fn(async () => 'saved-voice');
  const adapters = createCloudVoiceAdapters({
    models: { getById: async () => model },
    providers: { getByProviderId: async () => provider, getRotatedApiKey },
    permissions,
    transport: { fetch },
    speechVoiceId,
  });
  return { provider, model, adapters, getRotatedApiKey, fetch, speechVoiceId };
}

function audioPlayer(autoFinish = true) {
  let notify!: (status: { playing?: boolean; didJustFinish?: boolean }) => void;
  const { promise: started, resolve: start } = Promise.withResolvers<void>();
  const finish = () => notify({ didJustFinish: true });
  const player = {
    setPlaybackRate: jest.fn(),
    play: jest.fn(() => {
      start();
      if (autoFinish) finish();
      else notify({ playing: true });
    }),
    pause: jest.fn(),
    currentStatus: { playbackState: 'ready' },
    addListener: jest.fn((_event, listener: typeof notify) => {
      notify = listener;
      return { remove: jest.fn() };
    }),
    release: jest.fn(),
  };
  return { player, started, finish };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreatePlayer.mockReset().mockImplementation(() => audioPlayer().player);
});

test('records a WAV and uploads to the provider STT endpoint with the wire model and selected key', async () => {
  let finish: (event: VoiceRecordingResult) => void = () => {};
  const native = {
    start: jest.fn(async (_id: string) => {}),
    cancel: jest.fn(async () => {}),
    addListener: jest.fn((event, handler) => {
      if (event === 'finished') finish = handler;
      return { remove: jest.fn() };
    }),
  };
  jest.mocked(getVoiceInput).mockReturnValue(native as unknown as ReturnType<typeof getVoiceInput>);
  const { model, adapters, getRotatedApiKey, fetch } = setup(
    MODEL_CAPABILITY.AUDIO_TRANSCRIPT,
    'whisper-1',
  );
  fetch.mockResolvedValue(Response.json({ text: 'hello' }));
  const signal = new AbortController().signal;
  const onText = jest.fn();
  const session = await adapters.dictation(model.id).start({
    signal,
    language: 'en-US',
    onText,
    onLevel: jest.fn(),
  });
  expect(fetch).not.toHaveBeenCalled();
  finish({ id: native.start.mock.calls[0]![0], uri: 'file:///speech.wav' });
  await expect(session.result).resolves.toBe('hello');
  expect(onText).toHaveBeenCalledWith('hello');
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(getRotatedApiKey).toHaveBeenCalledWith('provider-copy');
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe('https://audio.example/stt/v1/audio/transcriptions');
  expect(init).toMatchObject({
    headers: { Authorization: 'Bearer selected-key', 'X-Project': 'project' },
    signal,
  });
  expect((init?.body as FormData).get('model')).toBe('whisper-1');
  expect((init?.body as FormData).get('language')).toBe('en');
});

test('rechecks provider enablement after recording before uploading audio', async () => {
  let finish: (event: VoiceRecordingResult) => void = () => {};
  const native = {
    start: jest.fn(async (_id: string) => {}),
    cancel: jest.fn(async () => {}),
    addListener: jest.fn((event, handler) => {
      if (event === 'finished') finish = handler;
      return { remove: jest.fn() };
    }),
  };
  jest.mocked(getVoiceInput).mockReturnValue(native as unknown as ReturnType<typeof getVoiceInput>);
  const { model, provider, adapters, fetch } = setup(
    MODEL_CAPABILITY.AUDIO_TRANSCRIPT,
    'whisper-1',
  );
  const onText = jest.fn();
  const session = await adapters.dictation(model.id).start({
    signal: new AbortController().signal,
    language: 'en-US',
    onText,
    onLevel: jest.fn(),
  });
  provider.isEnabled = false;
  finish({ id: native.start.mock.calls[0]![0], uri: 'file:///speech.wav' });
  await expect(session.result).rejects.toMatchObject({ code: 'provider-not-configured' });
  expect(onText).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

test('auditions a requested voice at normal speed through a WAV made from provider PCM', async () => {
  const { model, adapters, fetch, speechVoiceId } = setup(
    MODEL_CAPABILITY.AUDIO_GENERATION,
    'gpt-4o-mini-tts',
  );
  const { player } = audioPlayer();
  mockCreatePlayer.mockReturnValueOnce(player);
  fetch.mockResolvedValue(new Response(new Uint8Array([12, 34])));
  const signal = new AbortController().signal;
  await adapters
    .speech(model.id)
    .speak({ text: 'Sample', language: 'en-US', voiceId: 'coral', signal });
  expect(speechVoiceId).not.toHaveBeenCalled();
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe('https://provider.example/v1/audio/speech');
  expect(JSON.parse(String(init?.body))).toMatchObject({
    model: 'gpt-4o-mini-tts',
    voice: 'coral',
    response_format: 'pcm',
  });
  const wav: Uint8Array = mockWrite.mock.calls[0]![0];
  const header = new DataView(wav.buffer);
  expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF');
  expect(header.getUint32(24, true)).toBe(24000);
  expect(header.getUint32(40, true)).toBe(2);
  expect(wav.subarray(44)).toEqual(new Uint8Array([12, 34]));
  expect(player.setPlaybackRate).toHaveBeenCalledWith(1);
  expect(player.release.mock.invocationCallOrder[0]).toBeLessThan(
    mockDelete.mock.invocationCallOrder[0]!,
  );
});

test('applies the current rate on start, adjusts live audio in place and waits for explicit resume', async () => {
  const { model, adapters, fetch } = setup(MODEL_CAPABILITY.AUDIO_GENERATION, 'gpt-4o-mini-tts');
  const first = audioPlayer(false);
  const resumed = audioPlayer(false);
  mockCreatePlayer.mockReturnValueOnce(first.player).mockReturnValueOnce(resumed.player);
  fetch.mockResolvedValue(new Response(new Uint8Array([12, 34])));
  let rate: SpeechPlaybackRate = 1.25;
  const controls: { current: SpeechPlaybackControls | null } = { current: null };
  const onPhase = jest.fn();
  const reading = adapters.speech(model.id).speak({
    text: 'Sample',
    language: 'en-US',
    signal: new AbortController().signal,
    getPlaybackRate: () => rate,
    playback: {
      onControls: (value) => {
        controls.current = value;
      },
      onPhase,
      onProgress: jest.fn(),
    },
  });
  await first.started;
  expect(first.player.setPlaybackRate).toHaveBeenCalledWith(1.25);
  expect(first.player.setPlaybackRate.mock.invocationCallOrder[0]).toBeLessThan(
    first.player.play.mock.invocationCallOrder[0]!,
  );
  controls.current?.setPlaybackRate?.((rate = 2));
  expect(first.player.setPlaybackRate).toHaveBeenLastCalledWith(2);
  expect(first.player.play).toHaveBeenCalledTimes(1);

  controls.current?.pause();
  controls.current?.setPlaybackRate?.((rate = 0.75));
  expect(first.player.setPlaybackRate).toHaveBeenCalledTimes(2);
  expect(mockCreatePlayer).toHaveBeenCalledTimes(1);
  expect(onPhase).toHaveBeenLastCalledWith('paused');

  controls.current?.resume();
  await resumed.started;
  expect(resumed.player.setPlaybackRate).toHaveBeenCalledWith(0.75);
  expect(onPhase).toHaveBeenLastCalledWith('playing');
  resumed.finish();
  await reading;
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('selects the Volcengine Seed 2.0 speech resource for PCM synthesis and supports legacy X-Api-App-Key', async () => {
  const { model, adapters, fetch } = setup(
    MODEL_CAPABILITY.AUDIO_GENERATION,
    'doubao-tts-bigmodel',
    'volcengine-speech',
    {
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_TEXT_TO_SPEECH]: { baseUrl: 'https://openspeech.bytedance.com' },
      },
      settings: { extraHeaders: { 'X-Api-App-Key': 'legacy-app-id' } },
    },
  );
  fetch.mockResolvedValue(new Response('{"code":0,"data":"DCI="}\n'));
  await adapters.speech(model.id).speak({
    text: 'Sample',
    language: 'zh-CN',
    voiceId: '',
    signal: new AbortController().signal,
  });
  expect(fetch).toHaveBeenCalledWith(
    'https://openspeech.bytedance.com/api/v3/tts/unidirectional',
    expect.objectContaining({
      redirect: 'error',
      headers: expect.objectContaining({
        'X-Api-App-Id': 'legacy-app-id',
        'X-Api-Access-Key': 'selected-key',
        'X-Api-Resource-Id': 'seed-tts-2.0',
      }),
    }),
  );
  expect(mockWrite.mock.calls[0]![0].subarray(44)).toEqual(new Uint8Array([12, 34]));
});

test('does not acquire audio or resolve a key for a disabled provider', async () => {
  const { model, adapters, getRotatedApiKey } = setup(
    MODEL_CAPABILITY.AUDIO_GENERATION,
    'tts-1',
    'openai',
    { isEnabled: false },
  );
  const signal = new AbortController().signal;
  await expect(adapters.speech(model.id).status(signal)).resolves.toBe('needs-service');
  await expect(
    adapters.speech(model.id).speak({ text: 'Sample', language: 'en-US', signal }),
  ).rejects.toMatchObject({ code: 'provider-not-configured' });
  expect(getRotatedApiKey).not.toHaveBeenCalled();
  expect(mockCreatePlayer).not.toHaveBeenCalled();
});

test('uses the ElevenLabs voice endpoint without duplicating the API version', async () => {
  const { model, adapters, fetch } = setup(
    MODEL_CAPABILITY.AUDIO_GENERATION,
    'eleven_v3',
    'elevenlabs',
  );
  fetch.mockResolvedValue(
    new Response(
      JSON.stringify({
        voices: [{ voice_id: 'custom-voice', name: 'Custom Voice', labels: { language: 'en' } }],
      }),
    ),
  );
  const signal = new AbortController().signal;
  await expect(adapters.listVoices(model.id, 'speech', signal)).resolves.toContainEqual({
    id: 'custom-voice',
    name: 'Custom Voice',
    language: 'en',
  });
  expect(fetch).toHaveBeenCalledWith(
    'https://provider.example/v1/voices',
    expect.objectContaining({
      headers: { 'xi-api-key': 'selected-key', 'X-Project': 'project' },
    }),
  );
});

test('Realtime voice discovery is restricted to supported vendors and capability-matched voices', async () => {
  const signal = new AbortController().signal;
  const blocked = setup(MODEL_CAPABILITY.REALTIME, 'gpt-realtime', 'custom');
  await expect(
    blocked.adapters.listVoices(blocked.model.id, 'realtime', signal),
  ).rejects.toMatchObject({ code: 'provider-not-configured' });
  const allowed = setup(MODEL_CAPABILITY.REALTIME, 'doubao-realtime', 'volcengine-speech');
  const voices = await allowed.adapters.listVoices(allowed.model.id, 'realtime', signal);
  expect(voices.map((voice) => voice.id)).toContain('zh_female_vv_jupiter_bigtts');
  expect(voices.map((voice) => voice.id)).not.toContain('zh_female_vv_uranus_bigtts');
  expect(allowed.fetch).not.toHaveBeenCalled();

  const session = await allowed.adapters.resolveRealtime(allowed.model.id, signal);
  expect(session.credential).toMatchObject({ apiKey: 'selected-key' });
  expect(session.credential.appId).toBeUndefined();

  const legacyV1 = setup(MODEL_CAPABILITY.AUDIO_GENERATION, 'seed-tts-1.1', 'volcengine-speech');
  await expect(legacyV1.adapters.speech(legacyV1.model.id).status(signal)).resolves.toBe(
    'needs-service',
  );
});
