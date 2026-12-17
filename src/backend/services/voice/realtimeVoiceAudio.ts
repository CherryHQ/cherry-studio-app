import type { WebSocketFactory, WebSocketLike } from '@cherrystudio/voice-runtime/contracts';
import { toByteArray } from 'react-native-quick-base64';

import { safeParseJson } from '@/shared/utils/safeParseJson';

export const REALTIME_PLAYBACK_RATE = 24000;

export const createRealtimeSocket: WebSocketFactory = (url, options) => {
  // React Native accepts request headers only as the third constructor argument.
  const Socket = WebSocket as unknown as new (
    url: string,
    protocols?: string[],
    options?: { headers: Record<string, string> },
  ) => WebSocketLike;
  return options?.headers && Object.keys(options.headers).length
    ? new Socket(url, options.protocols, { headers: options.headers })
    : new Socket(url, options?.protocols);
};

type InputTranscript = (id: string, text: string, final: boolean) => void;
const OPENAI_TRANSCRIPTION = 'conversation.item.input_audio_transcription.';

/** The SDK emits OpenAI user finals without item identities. Observe its audio transcription
 * events on the same socket to keep concurrent drafts and late final results in their own rows. */
export function observeOpenAiInputTranscripts(socket: WebSocketLike, update: InputTranscript) {
  const drafts = new Map<string, string>();
  function onMessage({ data }: { data: unknown }) {
    if (typeof data !== 'string' || !data.includes(OPENAI_TRANSCRIPTION)) return;
    const parsed = safeParseJson(data);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return;
    const frame = parsed.value as Record<string, unknown>;
    if (typeof frame.item_id !== 'string') return;
    const id = `${frame.item_id}:${typeof frame.content_index === 'number' ? frame.content_index : 0}`;
    if (frame.type === `${OPENAI_TRANSCRIPTION}delta` && typeof frame.delta === 'string') {
      const text = (drafts.get(id) ?? '') + frame.delta;
      drafts.set(id, text);
      update(id, text, false);
    } else if (
      frame.type === `${OPENAI_TRANSCRIPTION}completed` &&
      typeof frame.transcript === 'string'
    ) {
      drafts.delete(id);
      update(id, frame.transcript, true);
    } else if (frame.type === `${OPENAI_TRANSCRIPTION}failed`) {
      drafts.delete(id);
    }
  }
  socket.addEventListener('message', onMessage);
  return () => socket.removeEventListener('message', onMessage);
}

/** Native capture is PCM16 LE mono at 16 kHz. OpenAI expects a continuous 24 kHz stream. */
export function createRealtimePcmDecoder(resample: boolean) {
  if (!resample) return toByteArray;
  let previous: number | undefined;
  let position = 0;
  return (base64: string) => {
    const bytes = toByteArray(base64);
    const input = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const output = new Uint8Array(Math.ceil(input.byteLength * 0.75) * 2);
    const pcm = new DataView(output.buffer);
    let written = 0;
    for (let offset = 0; offset + 1 < input.byteLength; offset += 2) {
      const sample = input.getInt16(offset, true);
      if (previous === undefined) {
        previous = sample;
        continue;
      }
      // Sample positions are measured in thirds of an input sample across native frames.
      while (position < 3) {
        pcm.setInt16(written, previous + ((sample - previous) * position) / 3, true);
        written += 2;
        position += 2;
      }
      position -= 3;
      previous = sample;
    }
    return output.subarray(0, written);
  };
}

export function pcmAudioLevel(bytes: Uint8Array) {
  const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = Math.floor(pcm.byteLength / 2);
  if (!samples) return 0;
  let power = 0;
  for (let index = 0; index < samples; index++) {
    const sample = pcm.getInt16(index * 2, true) / 32768;
    power += sample * sample;
  }
  return Math.sqrt(power / samples);
}
