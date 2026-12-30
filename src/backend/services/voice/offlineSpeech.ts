import {
  isOfflineSpeechVoice,
  OFFLINE_SPEECH_VOICES,
  type OfflineSpeechEngine,
  VoiceError,
} from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { getVoiceInput } from '../../../../modules/voice-input';
import type { SpeechEngine, SpeechRequest } from './engines';
import type { createSpeechModels } from './speechModels';
import { splitSpeechText } from './speechText';
import { playWaveSpeech } from './waveSpeech';

type SpeechModels = ReturnType<typeof createSpeechModels>;
type SpeechModel = ReturnType<SpeechModels['get']>;
const logger = loggerService.withContext('OfflineSpeech');

/** One model lease covers opening, playback, queued synthesis and disposal on both platforms. */
export function createOfflineSpeech(
  engine: OfflineSpeechEngine,
  models: SpeechModels,
  savedVoice: () => Promise<string>,
): SpeechEngine {
  let runtimeUnavailable = false;

  function nativeSpeech() {
    const native = getVoiceInput();
    if (runtimeUnavailable || !native?.closeOfflineSpeech) return null;
    const close = native.closeOfflineSpeech.bind(native);
    if (engine === 'kitten') {
      if (!native.openKittenSpeech || !native.synthesizeKittenSpeech) return null;
      return {
        kind: 'kitten' as const,
        close,
        open: native.openKittenSpeech.bind(native),
        synthesize: native.synthesizeKittenSpeech.bind(native),
      };
    }
    if (!native.openChibiSpeech || !native.synthesizeChibiSpeech) return null;
    return {
      kind: 'chibi' as const,
      close,
      open: native.openChibiSpeech.bind(native),
      synthesize: native.synthesizeChibiSpeech.bind(native),
    };
  }

  function select(id: string) {
    if (engine === 'mili') {
      if (isOfflineSpeechVoice(engine, id)) return models.get(id);
    } else if (isOfflineSpeechVoice(engine, id)) return models.get(engine);
    throw new VoiceError('invalid-voice', 'The selected offline voice is unavailable.');
  }

  async function installed(model: SpeechModel, signal: AbortSignal) {
    try {
      return await model.isReady(signal);
    } catch {
      // A failed package reports its storage error in Settings. Keep the other voices selectable.
      signal.throwIfAborted();
      return false;
    }
  }

  async function prepare(
    native: NonNullable<ReturnType<typeof nativeSpeech>>,
    { files }: SpeechModel,
    uri: string,
    id: string,
    request: SpeechRequest,
  ) {
    const path = decodeURIComponent(new URL(uri).pathname);
    if (native.kind === 'kitten' && 'model' in files) {
      const speech = await models.kitten.prepare(uri, id, request, native.synthesize);
      return { ...speech, open: () => native.open(path + files.model.name) };
    }
    if (native.kind !== 'chibi' || !('voice' in files))
      throw new VoiceError('invalid-voice', 'Incompatible voice package.');
    const chunks = splitSpeechText(request.text.replaceAll(String.fromCharCode(0), ' '), 60).filter(
      (chunk) => /[\p{L}\p{N}]/u.test(chunk),
    );
    return {
      chunks,
      open: () =>
        native.open(
          path + files.voice.name,
          path + files.yomi.name,
          files.words ? path + files.words.name : null,
        ),
      synthesize: (chunk: string) => native.synthesize(chunk, id),
    };
  }

  return {
    async status(signal, voiceId) {
      if (!nativeSpeech()) return 'unsupported';
      const model = select(voiceId ?? (await savedVoice()));
      return (await installed(model, signal)) ? 'ready' : 'needs-model';
    },
    async listVoices(_language, signal) {
      if (!nativeSpeech()) return [];
      if (engine !== 'mili') {
        const downloaded = await installed(models.get(engine), signal);
        return OFFLINE_SPEECH_VOICES[engine].map((voice) => ({ ...voice, downloaded }));
      }
      return Promise.all(
        OFFLINE_SPEECH_VOICES.mili.map(async (voice) => ({
          ...voice,
          downloaded: await installed(models.get(voice.id), signal),
        })),
      );
    },
    async speak(request) {
      const { voiceId, signal } = request;
      const native = nativeSpeech();
      if (!native)
        throw new VoiceError('unsupported', 'Offline speech requires a compatible client.');
      const id = voiceId ?? (await savedVoice());
      const model = select(id);
      const lease = await model.acquire(signal);
      try {
        signal.throwIfAborted();
        const speech = await prepare(native, model, lease.directory, id, request);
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
        const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
        if (typeof code === 'string' && /^ERR_SPEECH_[A-Z_]+$/.test(code))
          logger.warn('Offline synthesis failed', { engine, code });
        if (code === 'ERR_SPEECH_RUNTIME') {
          runtimeUnavailable = true;
          throw new VoiceError('unsupported', 'Offline speech runtime unavailable.');
        }
        if (code === 'ERR_SPEECH_MODEL') {
          lease.markLoadFailure();
          throw new VoiceError('model-load-failed', 'Could not load the installed voice.');
        }
        throw new VoiceError('failed', 'Offline speech failed.', { cause: error });
      } finally {
        lease.release();
      }
    },
  };
}
