import {
  createUniqueModelId,
  ENDPOINT_TYPE,
  MODEL_CAPABILITY,
  type Model,
} from '@/shared/data/types/model';
import { DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { getVoiceInput, type VoiceRecordingResult } from '../../../../../modules/voice-input';
import { createCloudVoiceAdapters } from '../cloudVoiceAdapters';
import { createNativePcmAudioSink } from '../nativeDuplexAudio';

jest.mock('../../../../../modules/voice-input', () => ({ getVoiceInput: jest.fn() }));
jest.mock('../nativeDuplexAudio', () => ({
  createNativePcmAudioSink: jest.fn(),
  isNativeDuplexAudioAvailable: () => true,
}));
jest.mock('expo-audio', () => ({
  getRecordingPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  requestRecordingPermissionsAsync: jest.fn(),
}));
const mockDelete = jest.fn();
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    bytes() {
      return Promise.resolve(new Uint8Array([1, 2, 3, 4]));
    }
    delete() {
      mockDelete();
    }
  },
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
  const sink = {
    write: jest.fn(),
    waitForBuffer: jest.fn(),
    flush: jest.fn(),
    finish: jest.fn(),
    dispose: jest.fn(),
  };
  jest.mocked(createNativePcmAudioSink).mockResolvedValue(sink);
  const adapters = createCloudVoiceAdapters({
    models: { getById: async () => model },
    providers: { getByProviderId: async () => provider, getRotatedApiKey },
    permissions,
    transport: { fetch },
    speechVoiceId,
  });
  return { provider, model, adapters, getRotatedApiKey, fetch, speechVoiceId, sink };
}

beforeEach(() => jest.clearAllMocks());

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
  fetch.mockResolvedValue(new Response(JSON.stringify({ text: 'hello' })));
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

test('auditions with a request voice and drains PCM before releasing playback', async () => {
  const { model, adapters, fetch, speechVoiceId, sink } = setup(
    MODEL_CAPABILITY.AUDIO_GENERATION,
    'gpt-4o-mini-tts',
  );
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
  expect(sink.write).toHaveBeenCalledWith(
    expect.objectContaining({
      data: new Uint8Array([12, 34]),
      encoding: 'pcm16',
      sampleRate: 24000,
    }),
  );
  expect(sink.finish.mock.invocationCallOrder[0]).toBeLessThan(
    sink.dispose.mock.invocationCallOrder[0]!,
  );
});

test('selects the Volcengine Seed 2.0 speech resource for PCM synthesis', async () => {
  const { model, adapters, fetch, sink } = setup(
    MODEL_CAPABILITY.AUDIO_GENERATION,
    'seed-tts-2.0',
    'volcengine-speech',
    {
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_TEXT_TO_SPEECH]: { baseUrl: 'https://openspeech.bytedance.com' },
      },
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
      headers: expect.objectContaining({
        'X-Api-Key': 'selected-key',
        'X-Api-Resource-Id': 'seed-tts-2.0',
      }),
    }),
  );
  expect(sink.write).toHaveBeenCalledWith(
    expect.objectContaining({ data: new Uint8Array([12, 34]) }),
  );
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
  expect(createNativePcmAudioSink).not.toHaveBeenCalled();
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
  const allowed = setup(MODEL_CAPABILITY.REALTIME, 'doubao-realtime', 'volcengine-speech', {
    settings: { extraHeaders: { 'X-Api-App-Id': 'app-id' } },
  });
  const voices = await allowed.adapters.listVoices(allowed.model.id, 'realtime', signal);
  expect(voices.map((voice) => voice.id)).toContain('zh_female_vv_jupiter_bigtts');
  expect(voices.map((voice) => voice.id)).not.toContain('zh_female_vv_uranus_bigtts');
  expect(allowed.fetch).not.toHaveBeenCalled();
});
