import type {
  WebSocketLike,
  WebSocketMessageEventLike,
} from '@cherrystudio/voice-runtime/contracts';

import {
  createRealtimePcmDecoder,
  createRealtimeSocket,
  observeOpenAiInputTranscripts,
} from '../realtimeVoiceAudio';

jest.mock('react-native-quick-base64', () => jest.requireActual('base64-js'));

test('uses React Native request headers and leaves the optional argument out when empty', () => {
  const previous = globalThis.WebSocket;
  const Socket = jest.fn();
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  try {
    createRealtimeSocket('wss://voice.example', {
      protocols: ['protocol'],
      headers: { Test: 'value' },
    });
    createRealtimeSocket('wss://voice.example', { headers: {} });
    expect(Socket.mock.calls).toEqual([
      ['wss://voice.example', ['protocol'], { headers: { Test: 'value' } }],
      ['wss://voice.example', undefined],
    ]);
  } finally {
    globalThis.WebSocket = previous;
  }
});

test('preserves interpolation across native PCM frames for OpenAI', () => {
  const decode = createRealtimePcmDecoder(true);
  expect([...decode('AAADAA==')]).toEqual([0, 0, 2, 0]);
  expect([...decode('BgAJAA==')]).toEqual([4, 0, 6, 0, 8, 0]);
});

test('keeps OpenAI transcription drafts associated with their item when finals arrive out of order', () => {
  let listener: ((event: WebSocketMessageEventLike) => void) | undefined;
  const removeEventListener = jest.fn();
  const socket = {
    addEventListener: jest.fn((_kind, notify) => {
      listener = notify;
    }),
    removeEventListener,
  } as unknown as WebSocketLike;
  const update = jest.fn();
  const unsubscribe = observeOpenAiInputTranscripts(socket, update);
  const emit = (type: string, item_id: string, value: object) =>
    listener?.({
      data: JSON.stringify({
        type: `conversation.item.input_audio_transcription.${type}`,
        item_id,
        ...value,
      }),
    });
  emit('delta', 'a', { delta: 'First' });
  emit('delta', 'b', { delta: 'Second' });
  emit('delta', 'a', { delta: ' question' });
  emit('completed', 'b', { transcript: 'Second question' });
  emit('completed', 'a', { transcript: 'First question' });
  expect(update.mock.calls).toEqual([
    ['a:0', 'First', false],
    ['b:0', 'Second', false],
    ['a:0', 'First question', false],
    ['b:0', 'Second question', true],
    ['a:0', 'First question', true],
  ]);
  unsubscribe();
  expect(removeEventListener).toHaveBeenCalledWith('message', listener);
});
