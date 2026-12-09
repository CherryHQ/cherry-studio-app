import { getVoiceVendor } from '@cherrystudio/voice-runtime/catalog';
import { discoverVoiceModels, discoverVoiceVoices } from '@cherrystudio/voice-runtime/discovery';
import { AppState, Platform } from 'react-native';

import { fileContent } from '@/backend/services/file/fileContent';
import type { NetworkRegion } from '@/backend/services/region';
import type { AgentProtocol } from '@/shared/contracts/agent';
import type {
  VOICE_ENGINE_PREFERENCE,
  VoiceCapability,
  VoiceEngineId,
  VoiceEngineStatus,
  AudioTranscriptionOptions,
  VoiceModule,
  VoiceVendorId,
} from '@/shared/contracts/voice';
import type { PreferenceSchema } from '@/shared/data/preference/preferenceSchema';
import type { AppLanguage } from '@/shared/utils/languages';

import { getVoiceInput } from '../../../../modules/voice-input';
import { voiceAudioSession } from './audioSession';
import {
  cloudDictationVendors,
  createCloudDictationEngine,
  createCloudTranscriptionEngine,
} from './cloudDictationEngine';
import { cloudSpeechVendors, createCloudSpeechEngine } from './cloudSpeechEngine';
import { createDeepseekDictation, createDeepseekTranscription } from './deepseekRecognition';
import { createDeepseekSpeech } from './deepseekSpeech';
import type { DictationEngine, TranscriptionEngine } from './engines';
import type { SystemPromptQueue } from './microphoneAccess';
import { createSenseVoiceDictationEngine } from './senseVoiceDictation';
import { createSenseVoiceTranscription } from './senseVoiceTranscription';
import { createSystemDictationEngine } from './systemDictation';
import { createSystemSpeechEngine } from './systemSpeech';
import { createSystemTranscription } from './systemTranscription';
import { transcribeAudioFile } from './transcribeAudioFile';
import { requireVoiceVendor, voiceAccountResolver, voiceFetch } from './voiceAccountResolver';
import { createVoiceCallRuntime } from './VoiceCallRuntime';
import { voiceCredentialStore } from './voiceCredentialStore';
import { createVoiceModel } from './voiceModel';
import { createVoiceRuntime } from './VoiceRuntime';

type VoicePreferences = {
  get(key: (typeof VOICE_ENGINE_PREFERENCE)[VoiceCapability]): Promise<VoiceEngineId | null>;
  get(key: 'feature.voice.system_voice' | 'feature.voice.deepseek_voice'): Promise<string>;
  readCached<
    K extends
      | 'feature.voice.background_reading'
      | 'feature.voice.cloud_models'
      | 'feature.voice.cloud_voices',
  >(
    key: K,
  ): PreferenceSchema[K];
  subscribeChange?(key: 'feature.voice.background_reading'): (listener: () => void) => () => void;
};

/**
 * Assembles the host's voice module: the only place that knows which native libraries stand
 * behind each engine. Adding an engine is an adapter plus one entry here.
 */
export function createVoice({
  preference,
  permissions,
  language,
  dictationLanguage,
  transcriptionLanguage,
  getRegion,
  resolveAgent,
}: {
  preference: VoicePreferences;
  permissions: SystemPromptQueue;
  language(): AppLanguage;
  dictationLanguage(): AppLanguage;
  transcriptionLanguage(): AppLanguage;
  getRegion(): Promise<NetworkRegion>;
  resolveAgent(): AgentProtocol;
}) {
  const model = createVoiceModel(getRegion);
  const isBackgroundReadingAllowed = () =>
    preference.readCached('feature.voice.background_reading');
  const cloudModel = (id: VoiceVendorId, capability: VoiceCapability) =>
    preference.readCached('feature.voice.cloud_models')[id]?.[capability];
  const cloudVoice = (id: VoiceVendorId) => preference.readCached('feature.voice.cloud_voices')[id];
  const isBackgrounded = () => AppState.currentState === 'background';
  function onBackground(listener: () => void) {
    const subscription = AppState.addEventListener('change', (state) => {
      // A permission dialog the voice action itself opened is not leaving the app.
      if (state === 'background' && !permissions.isPresentingSystemPrompt()) listener();
    });
    return () => subscription.remove();
  }

  const bindTranscription = (engine: {
    status(signal: AbortSignal): Promise<VoiceEngineStatus>;
    transcribe(
      uri: string,
      options: AudioTranscriptionOptions & { signal: AbortSignal },
    ): Promise<{ text: string; durationSeconds: number }>;
  }): TranscriptionEngine => ({
    status: engine.status,
    run: (input, options) => transcribeAudioFile(fileContent, engine.transcribe, input, options),
  });
  const bindDictation = (engine: DictationEngine): DictationEngine => ({
    status: engine.status,
    async start(input) {
      const release = await voiceAudioSession.acquire('capture');
      try {
        input.signal.throwIfAborted();
        const session = await engine.start(input);
        return { ...session, result: session.result.finally(release) };
      } catch (error) {
        await release();
        throw error;
      }
    },
  });
  const runtime = createVoiceRuntime({
    engines: {
      transcription: {
        openai: bindTranscription(
          createCloudTranscriptionEngine(
            'openai',
            () => cloudModel('openai', 'transcription'),
            transcriptionLanguage,
          ),
        ),
        'openai-compatible': bindTranscription(
          createCloudTranscriptionEngine(
            'openai-compatible',
            () => cloudModel('openai-compatible', 'transcription'),
            transcriptionLanguage,
          ),
        ),
        deepseek: bindTranscription(createDeepseekTranscription()),
        sensevoice: bindTranscription(createSenseVoiceTranscription(model)),
        system: bindTranscription(
          createSystemTranscription({ permissions, language: transcriptionLanguage }),
        ),
      },
      dictation: {
        ...Object.fromEntries(
          cloudDictationVendors.map((id) => [
            id,
            bindDictation(
              createCloudDictationEngine(id, permissions, () => cloudModel(id, 'dictation')),
            ),
          ]),
        ),
        deepseek: bindDictation(createDeepseekDictation(permissions)),
        system: bindDictation(createSystemDictationEngine({ permissions })),
        sensevoice: bindDictation(createSenseVoiceDictationEngine(model, permissions)),
      },
      speech: {
        ...Object.fromEntries(
          cloudSpeechVendors.map((id) => [
            id,
            createCloudSpeechEngine(id, () => ({
              model: cloudModel(id, 'speech'),
              voiceId: cloudVoice(id),
            })),
          ]),
        ),
        deepseek: createDeepseekSpeech(() => preference.get('feature.voice.deepseek_voice')),
        system: createSystemSpeechEngine({
          voice: () => preference.get('feature.voice.system_voice'),
        }),
      },
    },
    preference,
    language,
    dictationLanguage,
    canSpeakInBackground: () => Platform.OS === 'ios' && isBackgroundReadingAllowed(),
    isBackgrounded,
    beginBackgroundPlayback(labels, handlers) {
      if ((Platform.OS !== 'android' && Platform.OS !== 'ios') || !isBackgroundReadingAllowed()) {
        return undefined;
      }
      const native = getVoiceInput();
      if (!native?.beginPlayback || !native.endPlayback) return undefined;
      const endPlayback = native.endPlayback.bind(native);
      const requestPlaybackFocus = native.requestPlaybackFocus?.bind(native);
      const updatePlaybackState = native.updatePlaybackState?.bind(native);
      const id = globalThis.crypto.randomUUID();
      let isAdmitted = false;
      let isEnded = false;
      let endPromise: Promise<void> | undefined;

      const commandSubscription = native.addListener('playbackCommand', (event) => {
        if (event.id !== id || isEnded) return;
        if (event.action === 'pause') handlers.onPause();
        else if (event.action === 'resume') handlers.onResume();
        else if (event.action === 'interrupt') handlers.onInterrupt();
        else if (event.action === 'resume-interruption') handlers.onInterruptionEnded();
        else if (event.action === 'stop') handlers.onStop();
      });

      const end = () => {
        endPromise ??= (async () => {
          isEnded = true;
          commandSubscription.remove();
          try {
            if (Platform.OS === 'android' && isAdmitted) {
              await voiceAudioSession.playback(false).catch(() => {});
            }
          } finally {
            await endPlayback(id).catch(() => {});
          }
        })();
        return endPromise;
      };

      const admitted = native
        .beginPlayback({
          id,
          title: labels.title,
          subtitle: labels.subtitle,
          channelName: labels.channelName,
          playLabel: labels.play,
          pauseLabel: labels.pause,
          stopLabel: labels.stop,
          deepLinkUrl: labels.deepLinkUrl,
        })
        .then(
          () => {
            if (isEnded) return false;
            isAdmitted = true;
            return true;
          },
          () => {
            commandSubscription.remove();
            return false;
          },
        );

      return {
        admitted,
        ...(Platform.OS === 'android' && requestPlaybackFocus
          ? {
              async requestResume() {
                if (isEnded || !isAdmitted) return true;
                return (await requestPlaybackFocus(id).catch(() => false)) === true;
              },
            }
          : {}),
        async updateState(phase) {
          if (isEnded || !isAdmitted) return;
          await updatePlaybackState?.(id, phase);
        },
        end,
      };
    },
    onBackground,
  });
  const calls = createVoiceCallRuntime({
    permissions,
    resolveAgent,
    acquireCall: runtime.acquireCall,
    onBackground,
    isBackgrounded,
    language: dictationLanguage,
  });

  const unsubscribePreference = preference.subscribeChange?.('feature.voice.background_reading')(
    () => {
      if (!isBackgroundReadingAllowed()) runtime.revokeBackgroundPlayback();
    },
  );

  const module: VoiceModule = {
    ...runtime.module,
    ...calls.module,
    localModel: model.module,
    listVoiceAccounts: (options) => voiceAccountResolver.listMatchedAccounts(options?.signal),
    async saveStandaloneCredential(vendorId, input, options) {
      options?.signal?.throwIfAborted();
      await voiceCredentialStore.save(requireVoiceVendor(vendorId), input);
    },
    async deleteStandaloneCredential(vendorId, options) {
      options?.signal?.throwIfAborted();
      await voiceCredentialStore.clear(requireVoiceVendor(vendorId));
    },
    async listVoiceModels(id, options) {
      const vendorId = requireVoiceVendor(id);
      const signal = options?.signal;
      const credential = await voiceAccountResolver.resolveVoiceCredential(vendorId, signal);
      return credential
        ? discoverVoiceModels({ vendorId, credential, signal }, { fetch: voiceFetch })
        : [...getVoiceVendor(vendorId).builtinModels];
    },
    async listVendorVoices(id, options) {
      const vendorId = requireVoiceVendor(id);
      const signal = options?.signal;
      const credential = await voiceAccountResolver.resolveVoiceCredential(vendorId, signal);
      return credential
        ? discoverVoiceVoices({ vendorId, credential, signal }, { fetch: voiceFetch })
        : [...getVoiceVendor(vendorId).builtinVoices];
    },
  };
  return {
    module,
    async dispose() {
      unsubscribePreference?.();
      // Stop admission/downloads immediately; runtime joins native recognition before disposal ends.
      await Promise.all([calls.dispose(), runtime.dispose(), model.dispose()]);
    },
  };
}
