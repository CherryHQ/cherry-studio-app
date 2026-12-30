import {
  isOfflineSpeechVoice,
  OFFLINE_SPEECH_VOICES,
  type OfflineSpeechEngine,
  VoiceError,
} from '@/shared/contracts/voice';

import { getVoiceInput } from '../../../../modules/voice-input';
import type { SpeechEngine, SpeechRequest } from './engines';
import { prepareKittenSpeech } from './kittenSpeech';
import { CHIBI_ASSETS, KITTEN_ASSETS, MILI_YOMI, miliVoiceAsset } from './speechAssets';
import type { createSpeechModels } from './speechModels';
import { splitSpeechText } from './speechText';
import { playWaveSpeech } from './waveSpeech';

function nativeSpeech(engine: OfflineSpeechEngine) {
  const native = getVoiceInput();
  if (!native?.closeOfflineSpeech) return null;
  const close = native.closeOfflineSpeech.bind(native);

  if (engine === 'kitten') {
    if (!native.openKittenSpeech || !native.synthesizeKittenSpeech) return null;
    const open = native.openKittenSpeech.bind(native);
    const synthesize = native.synthesizeKittenSpeech.bind(native);
    return {
      close,
      async prepare(uri: string, path: string, id: string, request: SpeechRequest) {
        const speech = await prepareKittenSpeech(uri, id, request, synthesize);
        return { ...speech, open: () => open(path + KITTEN_ASSETS.model.name) };
      },
    };
  }

  if (!native.openChibiSpeech || !native.synthesizeChibiSpeech) return null;
  const open = native.openChibiSpeech.bind(native);
  const synthesize = native.synthesizeChibiSpeech.bind(native);
  return {
    close,
    prepare(_uri: string, path: string, id: string, request: SpeechRequest) {
      const chunks = splitSpeechText(
        request.text.replaceAll(String.fromCharCode(0), ' '),
        60,
      ).filter((chunk) => /[\p{L}\p{N}]/u.test(chunk));
      return {
        chunks,
        open: () =>
          isOfflineSpeechVoice('mili', id)
            ? open(path + miliVoiceAsset(id).name, path + MILI_YOMI.name, null)
            : open(
                path + CHIBI_ASSETS.voice.name,
                path + CHIBI_ASSETS.yomi.name,
                path + CHIBI_ASSETS.words.name,
              ),
        synthesize: (chunk: string) => synthesize(chunk, id),
      };
    },
  };
}

/** One model lease covers opening, playback, queued synthesis and disposal on both platforms. */
export function createOfflineSpeech(
  engine: OfflineSpeechEngine,
  models: ReturnType<typeof createSpeechModels>,
  savedVoice: () => Promise<string>,
): SpeechEngine {
  async function selectedVoice(override?: string) {
    const id = override ?? (await savedVoice());
    if (!isOfflineSpeechVoice(engine, id))
      throw new VoiceError('invalid-voice', 'The selected offline voice is unavailable.');
    return id;
  }

  function modelFor(id: string) {
    if (engine !== 'mili') return models.get(engine);
    if (!isOfflineSpeechVoice('mili', id))
      throw new VoiceError('invalid-voice', 'Invalid Mandarin voice.');
    return models.get(id);
  }

  async function installed(id: string, signal: AbortSignal) {
    try {
      return await modelFor(id).isReady(signal);
    } catch {
      // A failed package reports its storage error in Settings. Keep the other voices selectable.
      signal.throwIfAborted();
      return false;
    }
  }

  return {
    async status(signal, voiceId) {
      if (!nativeSpeech(engine)) return 'unsupported';
      return (await installed(await selectedVoice(voiceId), signal)) ? 'ready' : 'needs-model';
    },
    async listVoices(_language, signal) {
      if (!nativeSpeech(engine)) return [];
      return Promise.all(
        OFFLINE_SPEECH_VOICES[engine].map(async (voice) => ({
          ...voice,
          downloaded: await installed(voice.id, signal),
        })),
      );
    },
    async speak(request) {
      const { voiceId, signal } = request;
      const native = nativeSpeech(engine);
      if (!native)
        throw new VoiceError('unsupported', 'Offline speech requires a compatible client.');
      const id = await selectedVoice(voiceId);
      const lease = await modelFor(id).acquire(signal);
      try {
        const path = decodeURIComponent(new URL(lease.directory).pathname);
        signal.throwIfAborted();
        const speech = await native.prepare(lease.directory, path, id, request);
        signal.throwIfAborted();
        if (!speech.chunks.length) return;
        await speech.open();
        try {
          signal.throwIfAborted();
          await playWaveSpeech(request, speech.chunks, engine, async (chunk, chunkSignal) => {
            chunkSignal.throwIfAborted();
            const bytes = await speech.synthesize(chunk);
            chunkSignal.throwIfAborted();
            return bytes;
          });
        } finally {
          await native.close();
        }
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof VoiceError) throw error;
        throw new VoiceError('failed', 'Offline speech failed.', { cause: error });
      } finally {
        lease.release();
      }
    },
  };
}
