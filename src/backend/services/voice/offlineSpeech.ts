import { type OfflineSpeechEngine, type SpeechVoice, VoiceError } from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { getVoiceInput } from '../../../../modules/voice-input';
import type { SpeechEngine, SpeechRequest } from './engines';
import type { VoiceAsset, VoiceModel } from './voiceModel';
import { playWaveSpeech } from './waveSpeech';

const logger = loggerService.withContext('OfflineSpeech');

type PreparedSpeech = {
  chunks: string[];
  open(): Promise<void>;
  synthesize(chunk: string): Promise<Uint8Array>;
};

type PrepareSpeech = (
  uri: string,
  id: string,
  request: SpeechRequest,
) => Promise<PreparedSpeech> | PreparedSpeech;

/** Bind optional native methods only when the installed client supports this adapter. */
export type SpeechAdapter = {
  /** Download and verify exactly the files used by this adapter. */
  readonly assets: readonly VoiceAsset[];
  connect(native: NonNullable<ReturnType<typeof getVoiceInput>>): PrepareSpeech | undefined;
  clear?(): void;
};

export type SpeechPack = {
  voices: readonly SpeechVoice[];
  model: VoiceModel;
  adapter: SpeechAdapter;
};

/** One model lease covers opening, playback, queued synthesis and disposal on both platforms. */
export function createOfflineSpeech(
  engine: OfflineSpeechEngine,
  packs: readonly SpeechPack[],
  savedVoice: () => Promise<string>,
): SpeechEngine {
  let runtimeUnavailable = false;

  function connect(pack: SpeechPack) {
    const native = getVoiceInput();
    if (runtimeUnavailable || !native?.closeOfflineSpeech) return null;
    const prepare = pack.adapter.connect(native);
    return prepare ? { prepare, close: native.closeOfflineSpeech.bind(native) } : null;
  }

  function select(id: string) {
    const pack = packs.find(({ voices }) => voices.some((voice) => voice.id === id));
    if (!pack) throw new VoiceError('invalid-voice', 'The selected offline voice is unavailable.');
    return pack;
  }

  async function installed(model: VoiceModel, signal: AbortSignal) {
    try {
      return await model.isReady(signal);
    } catch {
      // A failed package reports its storage error in Settings. Keep the other voices selectable.
      signal.throwIfAborted();
      return false;
    }
  }

  return {
    async status(signal, voiceId) {
      const pack = select(voiceId ?? (await savedVoice()));
      if (!connect(pack)) return 'unsupported';
      return (await installed(pack.model, signal)) ? 'ready' : 'needs-model';
    },
    async listVoices(_language, signal) {
      const groups = await Promise.all(
        packs.map(async (pack) => {
          if (!connect(pack)) return [];
          const downloaded = await installed(pack.model, signal);
          return pack.voices.map((voice) => ({ ...voice, downloaded }));
        }),
      );
      return groups.flat();
    },
    async speak(request) {
      const { voiceId, signal } = request;
      const id = voiceId ?? (await savedVoice());
      const pack = select(id);
      const native = connect(pack);
      if (!native)
        throw new VoiceError('unsupported', 'Offline speech requires a compatible client.');
      const { model } = pack;
      const lease = await model.acquire(signal);
      try {
        signal.throwIfAborted();
        const speech = await native.prepare(lease.directory, id, request);
        signal.throwIfAborted();
        if (!speech.chunks.length) return;
        await speech.open();
        try {
          signal.throwIfAborted();
          await playWaveSpeech(request, speech.chunks, async (chunk, chunkSignal) => {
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
