import { getBaseUrl } from '@cherrystudio/ai-runtime/provider';

import { providerService } from '@/backend/data/services/ProviderService';
import { createHttpClient } from '@/backend/services/http';
import { VoiceError, type MinimaxSpeechEngineId } from '@/shared/contracts/voice';

import type { SpeechEngine } from './engines';
import { playSynthesizedSpeech } from './playSynthesizedSpeech';
import { splitSpeechText } from './speechText';

const origins = {
  minimax: 'https://api.minimaxi.com',
  'minimax-global': 'https://api.minimax.io',
} as const;

type SpeechResponse = {
  base_resp?: { status_code?: number };
  data?: { audio?: string } | null;
};

function decodeSpeech(response: SpeechResponse | null) {
  const audio = response?.data?.audio;
  if (
    response?.base_resp?.status_code !== 0 ||
    typeof audio !== 'string' ||
    !audio ||
    audio.length % 2 ||
    /[^a-fA-F0-9]/.test(audio)
  ) {
    throw new VoiceError('failed', 'MiniMax returned invalid speech audio.');
  }
  const bytes = new Uint8Array(audio.length / 2);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(audio.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

export function createMinimaxSpeech(id: MinimaxSpeechEngineId): SpeechEngine {
  const origin = origins[id];
  async function configuredProvider(signal: AbortSignal) {
    const provider = await providerService.getByProviderId(id);
    signal.throwIfAborted();
    const url = new URL(getBaseUrl(provider));
    if (
      !provider.isEnabled ||
      provider.authType !== 'api-key' ||
      url.origin !== origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new VoiceError(
        'provider-not-configured',
        'Configure the selected MiniMax provider first.',
      );
    }
    return provider;
  }

  return {
    async status(signal) {
      try {
        const provider = await configuredProvider(signal);
        const { keys } = await providerService.listApiKeys(provider.id, { enabled: true });
        signal.throwIfAborted();
        return keys.some((entry) => entry.key.trim()) ? 'ready' : 'needs-service';
      } catch {
        signal.throwIfAborted();
        return 'needs-service';
      }
    },
    async listVoices(_language, signal) {
      signal.throwIfAborted();
      return [];
    },
    async speak(request) {
      const chunks = splitSpeechText(request.text, 400, 140);
      if (!chunks.length) return;
      const provider = await configuredProvider(request.signal);
      const key = await providerService.resolveApiKey(provider.id);
      request.signal.throwIfAborted();
      if (!key.value.trim())
        throw new VoiceError(
          'provider-not-configured',
          'Configure the selected MiniMax provider first.',
        );
      const api = createHttpClient({ baseUrl: origin, timeoutMs: 180_000 });
      await playSynthesizedSpeech(request, chunks, async (text, signal) => {
        const { data } = await api.request<SpeechResponse>({
          method: 'POST',
          path: '/v1/t2a_v2',
          headers: { Authorization: `Bearer ${key.value}` },
          body: {
            model: 'speech-2.8-hd',
            text,
            stream: false,
            output_format: 'hex',
            language_boost: 'auto',
            voice_setting: { voice_id: 'English_expressive_narrator' },
            audio_setting: { format: 'wav' },
          },
          maxResponseBytes: 32 * 1024 * 1024,
          redirect: 'error',
          signal,
        });
        signal.throwIfAborted();
        return decodeSpeech(data);
      });
    },
  };
}
