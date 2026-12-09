import { fromByteArray } from 'react-native-quick-base64';

import { createVoicePcmDecoder, createVoiceSocket } from '../cloudDictationEngine';
import { createCloudSpeechEngine } from '../cloudSpeechEngine';
import { createNativePcmAudioSink, type NativePcmAudioSink } from '../nativeDuplexAudio';
import { voiceFetch } from '../voiceAccountResolver';

jest.mock('react-native-quick-base64', () => jest.requireActual('base64-js'));
jest.mock('../nativeDuplexAudio', () => ({ createNativePcmAudioSink: jest.fn() }));
jest.mock('../audioSession', () => ({
  voiceAudioSession: { playback: jest.fn(), acquire: jest.fn(async () => jest.fn()) },
}));
jest.mock('../voiceAccountResolver', () => ({
  voiceFetch: jest.fn(),
  voiceAccountResolver: { requireVoiceCredential: jest.fn(async () => ({ apiKey: 'voice-key' })) },
  toVoiceError: (error: unknown) => error,
}));

test('streams OpenAI-compatible speech as 24 kHz PCM and reports completion after the sink drains', async () => {
  const signal = new AbortController().signal;
  const bytes = Uint8Array.of(1, 2, 3, 4);
  const write = jest.fn();
  const drain = Promise.withResolvers<void>();
  const finishing = Promise.withResolvers<void>();
  const finish = jest.fn(() => {
    finishing.resolve();
    return drain.promise;
  });
  const sink: NativePcmAudioSink = { write, finish, flush: jest.fn(), dispose: jest.fn() };
  jest.mocked(createNativePcmAudioSink).mockResolvedValueOnce(sink);
  jest.mocked(voiceFetch).mockResolvedValueOnce({
    ok: true,
    arrayBuffer: async () => bytes.buffer,
  } as Response);
  const speech = createCloudSpeechEngine('openai-compatible', () => ({}));
  const playback = { onPhase: jest.fn(), onProgress: jest.fn(), onControls: jest.fn() };
  const reading = speech.speak({ text: 'A short sentence.', language: 'en-US', signal, playback });
  await finishing.promise;
  expect(voiceFetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/audio\/speech$/),
    expect.objectContaining({
      body: expect.stringContaining('"voice":"alloy"'),
    }),
  );
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({ data: bytes, encoding: 'pcm16', sampleRate: 24000 }),
  );
  expect(playback.onProgress).toHaveBeenLastCalledWith({ completedChunks: 0, totalChunks: 1 });
  drain.resolve();
  await reading;
  expect(playback.onProgress).toHaveBeenLastCalledWith({ completedChunks: 1, totalChunks: 1 });
  expect(sink.dispose).toHaveBeenCalledTimes(1);
});

test('resamples OpenAI PCM across native packet boundaries and passes other vendors through', () => {
  const pcm = (samples: number[]) => {
    const bytes = new Uint8Array(samples.length * 2);
    const view = new DataView(bytes.buffer);
    samples.forEach((sample, index) => view.setInt16(index * 2, sample, true));
    return bytes;
  };
  const decode = createVoicePcmDecoder('openai');
  expect(decode(fromByteArray(pcm([0, 300])))).toEqual(pcm([0, 200]));
  expect(decode(fromByteArray(pcm([600, 900])))).toEqual(pcm([400, 600, 800]));
  expect(decode(fromByteArray(pcm([1200])))).toEqual(pcm([1000]));
  expect(decode(fromByteArray(pcm([1500, 1800, 2100])))).toEqual(
    pcm([1200, 1400, 1600, 1800, 2000]),
  );
  expect(createVoicePcmDecoder('gemini')(fromByteArray(pcm([12, -12])))).toEqual(pcm([12, -12]));
});

test('sends WebSocket headers via React Native and translates OpenAI transcription to GA', () => {
  const send = jest.fn();
  const socket = jest.fn(function () {
    return { send };
  });
  const original = globalThis.WebSocket;
  globalThis.WebSocket = socket as unknown as typeof WebSocket;
  try {
    const ws = createVoiceSocket()('wss://api.openai.com/v1/realtime', {
      headers: { Authorization: 'Bearer example', 'OpenAI-Beta': 'realtime=v1' },
    });
    ws.send(
      JSON.stringify({
        type: 'transcription_session.update',
        session: { input_audio_transcription: { model: 'gpt-4o-mini-transcribe' } },
      }),
    );
    expect(socket).toHaveBeenCalledWith('wss://api.openai.com/v1/realtime', undefined, {
      headers: { Authorization: 'Bearer example' },
    });
    expect(JSON.parse(send.mock.calls[0]![0])).toEqual({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            transcription: { model: 'gpt-4o-mini-transcribe' },
            format: { type: 'audio/pcm', rate: 24000 },
          },
        },
      },
    });
  } finally {
    globalThis.WebSocket = original;
  }
});
