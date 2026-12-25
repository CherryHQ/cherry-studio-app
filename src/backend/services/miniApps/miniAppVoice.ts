import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import type { VoiceModule, VoiceSelectionId } from '@/shared/contracts/voice';
import { isUniqueModelId, parseUniqueModelId } from '@/shared/data/types/model';
import {
  MiniAppError,
  type MiniAppCapabilityMethod,
  type MiniAppPermissionLeaf,
  type MiniAppRecord,
} from '@/shared/miniApp';
import { isAudioMediaType, resolveAudioImportMediaType } from '@/shared/utils/audioFileTypes';

import type { MiniAppStore } from './MiniAppStore';

export type MiniAppVoicePort = {
  module: Pick<
    VoiceModule,
    | 'getEffectiveEngine'
    | 'getEngineStatus'
    | 'getActivity'
    | 'speak'
    | 'stopSpeaking'
    | 'startDictation'
    | 'listVoices'
  >;
  transcribePrivate(
    uri: string,
    engine: VoiceSelectionId,
    signal: AbortSignal,
  ): Promise<{ text: string; durationSeconds: number }>;
};

function externalVoiceServiceLabel(engine: VoiceSelectionId): string | null {
  if (engine === 'deepseek') return 'DeepSeek';
  if (isUniqueModelId(engine)) return parseUniqueModelId(engine).providerId;
  return null;
}

export class MiniAppVoice {
  private dictation?: { key: string; stop(): void };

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
      if (this.dictation?.key === key) this.dictation.stop();
      return { ok: true };
    }
    const ready = async (
      capability: 'speech' | 'dictation' | 'transcription',
      operationSignal = signal,
    ) => {
      const engine = await voice.getEffectiveEngine(capability, { signal: operationSignal });
      return engine &&
        (await voice.getEngineStatus(capability, engine, { signal: operationSignal })) === 'ready'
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
    if (method === 'voice.dictate') {
      if (this.dictation) throw new MiniAppError('Unavailable', 'Dictation already in progress.');
      const controller = new AbortController();
      const linked = linkAbortSignals([signal, controller.signal]);
      const pending = { key, stop: () => controller.abort() };
      this.dictation = pending;
      try {
        const engine = await ready('dictation', linked.signal);
        linked.signal.throwIfAborted();
        if (!engine)
          throw new MiniAppError('Unavailable', 'The selected voice engine is not ready.');
        await confirm(method, externalVoiceServiceLabel(engine) ?? engine);
        linked.signal.throwIfAborted();
        if (voice.getActivity().kind !== 'idle')
          throw new MiniAppError('Unavailable', 'Another voice operation is running.');
        const session = await voice.startDictation({
          signal: linked.signal,
          expectedEngine: engine,
        });
        pending.stop = () => session.stop();
        return { text: await session.result };
      } catch (error) {
        if (error instanceof MiniAppError) throw error;
        throw new MiniAppError(
          linked.signal.aborted ? 'Cancelled' : 'Unavailable',
          'Dictation failed.',
          { cause: error },
        );
      } finally {
        this.dictation = undefined;
        linked.dispose();
      }
    }
    const engine = await ready(method === 'voice.transcribe' ? 'transcription' : 'speech');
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
    const externalService = externalVoiceServiceLabel(engine);
    if (externalService) await confirm(method, externalService);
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
      return await this.store.withFileSnapshot(app, params.name as string, signal, (uri) =>
        transcribePrivate(uri, engine, signal),
      );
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
