import { createHttpClient } from '@/backend/services/http';
import {
  isDeepseekConfigured,
  resolveDeepseekConnection,
} from '@/backend/services/providers/deepseekConnection';
import { isSpeechVoiceId, VOICE_ENGINE_DEFINITIONS, VoiceError } from '@/shared/contracts/voice';

import type { SpeechEngine } from './engines';
import { splitSpeechText } from './speechText';
import { playWaveSpeech } from './waveSpeech';

const voices = VOICE_ENGINE_DEFINITIONS.deepseek.voices;

/** Complete answers are synthesized in bounded utterances through the existing voice activity. */
export function createDeepseekSpeech(voice: () => Promise<string>): SpeechEngine {
  return {
    async status(signal) {
      return (await isDeepseekConfigured(signal)) ? 'ready' : 'needs-service';
    },
    async listVoices(_language, signal) {
      signal.throwIfAborted();
      return voices.map((entry) => ({ ...entry }));
    },
    async speak(request) {
      const { text, voiceId, signal } = request;
      const chunks = splitSpeechText(text, 400, 140);
      if (chunks.length === 0) return;
      const selectedId = voiceId ?? (await voice());
      signal.throwIfAborted();
      if (!isSpeechVoiceId('deepseek', selectedId))
        throw new VoiceError('invalid-voice', 'The selected DeepSeek voice is unavailable.');
      const connection = await resolveDeepseekConnection(signal);
      signal.throwIfAborted();
      const api = createHttpClient({ baseUrl: connection.baseUrl, timeoutMs: 180_000 });

      async function synthesize(chunk: string, requestSignal: AbortSignal): Promise<Uint8Array> {
        requestSignal.throwIfAborted();
        const response = await api.request<ArrayBuffer>({
          method: 'POST',
          path: '/v1/tools/tts',
          body: { text: chunk, voice_id: selectedId, format: 'wav', filter_markdown: false },
          headers: connection.headers,
          responseType: 'arraybuffer',
          maxResponseBytes: 16 * 1024 * 1024,
          redirect: 'error',
          signal: requestSignal,
        });
        requestSignal.throwIfAborted();
        const bytes = new Uint8Array(response.data);
        if (
          !response.headers['content-type']?.startsWith('audio/wav') ||
          bytes.length < 44 ||
          String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF' ||
          String.fromCharCode(...bytes.subarray(8, 12)) !== 'WAVE'
        )
          throw new VoiceError('failed', 'DeepSeek returned invalid speech audio.');
        return bytes;
      }

      await playWaveSpeech(request, chunks, synthesize);
    },
  };
}
