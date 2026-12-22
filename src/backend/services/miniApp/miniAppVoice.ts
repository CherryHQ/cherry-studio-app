import type { DictationSession, VoiceEngineId, VoiceModule } from '@/shared/contracts/voice';
import {
  MiniAppError,
  type MiniAppCapabilityMethod,
  type MiniAppPermissionLeaf,
  type MiniAppRecord,
} from '@/shared/miniApp';
import { isAudioMediaType, resolveAudioImportMediaType } from '@/shared/utils/audioFileTypes';

import type { MiniAppStore } from './MiniAppStore';

export type MiniAppVoicePort = {
  module: VoiceModule;
  transcribePrivate(
    uri: string,
    engine: VoiceEngineId,
    signal: AbortSignal,
  ): Promise<{ text: string; durationSeconds: number }>;
};

export class MiniAppVoice {
  private dictation?: { key: string; session: DictationSession };

  constructor(
    private readonly store: MiniAppStore,
    private readonly getVoice?: () => MiniAppVoicePort,
  ) {}

  async invoke(
    app: MiniAppRecord,
    method: Extract<MiniAppCapabilityMethod, `voice.${string}`>,
    params: Record<string, unknown>,
    signal: AbortSignal,
    confirm: (permission: MiniAppPermissionLeaf, detail: string) => Promise<void>,
  ) {
    if (!this.getVoice) throw new MiniAppError('Unavailable', 'Voice is unavailable.');
    const { module: voice, transcribePrivate } = this.getVoice();
    const key = 'miniapp:' + app.id;
    if (method === 'voice.stopSpeaking') {
      voice.stopSpeaking({ key });
      return { ok: true };
    }
    if (method === 'voice.stopDictation') {
      if (this.dictation?.key === key) this.dictation.session.stop();
      return { ok: true };
    }
    const ready = async (capability: 'speech' | 'dictation' | 'transcription') => {
      const engine = await voice.getEffectiveEngine(capability, { signal });
      return engine && (await voice.getEngineStatus(capability, engine, { signal })) === 'ready'
        ? engine
        : null;
    };
    if (method === 'voice.getCapabilities') {
      const allowed = (permission: MiniAppPermissionLeaf) =>
        app.grantedPermissions.includes(permission);
      return {
        speak: allowed('voice.speak') && !!(await ready('speech')),
        dictate: allowed('voice.dictate') && !!(await ready('dictation')),
        transcribe:
          allowed('voice.transcribe') && allowed('file.load') && !!(await ready('transcription')),
      };
    }
    const engine = await ready(
      method === 'voice.dictate'
        ? 'dictation'
        : method === 'voice.transcribe'
          ? 'transcription'
          : 'speech',
    );
    if (!engine) throw new MiniAppError('Unavailable', 'The selected voice engine is not ready.');
    if (method === 'voice.listVoices') return voice.listVoices(engine, { signal });
    if (
      method === 'voice.speak' &&
      (typeof params.text !== 'string' || !params.text.trim() || params.text.length > 10000)
    )
      throw new MiniAppError('InvalidArgument', 'Expected 1 to 10000 characters.');
    if (
      method === 'voice.transcribe' &&
      (typeof params.name !== 'string' ||
        !isAudioMediaType(resolveAudioImportMediaType(params.name)))
    )
      throw new MiniAppError('InvalidArgument', 'Expected a private audio filename.');
    if (method === 'voice.dictate' || engine === 'deepseek')
      await confirm(method, engine === 'deepseek' ? 'DeepSeek' : engine);
    signal.throwIfAborted();
    if (voice.getActivity().kind !== 'idle')
      throw new MiniAppError('Unavailable', 'Another voice operation is running.');
    try {
      if (method === 'voice.speak') {
        await voice.speak(params.text as string, {
          key,
          signal,
          inputFormat: 'plainText',
          expectedEngine: engine,
        });
        return { ok: true };
      }
      if (method === 'voice.transcribe') {
        const uri = await this.store.getSavedFileUri(app.id, params.name as string);
        if (!uri) throw new MiniAppError('Unavailable', 'Private audio file not found.');
        signal.throwIfAborted();
        return await transcribePrivate(uri, engine, signal);
      }
      const session = await voice.startDictation({ signal, expectedEngine: engine });
      this.dictation = { key, session };
      try {
        return { text: await session.result };
      } finally {
        if (this.dictation?.session === session) this.dictation = undefined;
      }
    } catch (error) {
      if (error instanceof MiniAppError) throw error;
      throw new MiniAppError(
        signal.aborted ? 'Cancelled' : 'Unavailable',
        'Voice operation failed.',
        { cause: error },
      );
    }
  }
}
