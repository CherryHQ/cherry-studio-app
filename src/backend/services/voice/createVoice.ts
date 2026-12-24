import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { AppState, Platform } from 'react-native';

import type { ModelService } from '@/backend/data/services/ModelService';
import type { ProviderService } from '@/backend/data/services/ProviderService';
import { fileContent } from '@/backend/services/file/fileContent';
import type { NetworkRegion } from '@/backend/services/region';
import type { AgentProtocol } from '@/shared/contracts/agent';
import {
  type AudioTranscriptionOptions,
  type RealtimeAudioRoute,
  type RealtimeNoiseReduction,
  type RealtimeVadEagerness,
  SPEECH_PLAYBACK_RATE_PREFERENCE,
  type SpeechPlaybackRate,
  VoiceError,
  type VOICE_ENGINE_PREFERENCE,
  type VoiceCapability,
  type VoiceEngineStatus,
  type VoiceSelectionId,
} from '@/shared/contracts/voice';
import type { UniqueModelId } from '@/shared/data/types/model';
import type { AppLanguage } from '@/shared/utils/languages';

import { getVoiceInput } from '../../../../modules/voice-input';
import { voiceAudioSession } from './audioSession';
import { createCloudVoiceAdapters } from './cloudVoiceAdapters';
import { createDeepseekDictation, createDeepseekTranscription } from './deepseekRecognition';
import { createDeepseekSpeech } from './deepseekSpeech';
import type { DictationEngine, TranscriptionEngine } from './engines';
import { requireAccess, type SystemPromptQueue } from './microphoneAccess';
import { isNativeDuplexAudioAvailable } from './nativeDuplexAudio';
import {
  loadRealtimeSessionContext,
  type RealtimeSessionContextDeps,
} from './realtimeSessionContext';
import { createRealtimeVoiceController } from './realtimeVoiceController';
import { createSenseVoiceDictationEngine } from './senseVoiceDictation';
import { createSenseVoiceTranscription } from './senseVoiceTranscription';
import { createSystemDictationEngine } from './systemDictation';
import { createSystemSpeechEngine } from './systemSpeech';
import { createSystemTranscription } from './systemTranscription';
import { transcribeAudioFile } from './transcribeAudioFile';
import { createVoiceModel } from './voiceModel';
import { createVoiceRuntime } from './VoiceRuntime';

type VoicePreferences = {
  get(key: (typeof VOICE_ENGINE_PREFERENCE)[VoiceCapability]): Promise<VoiceSelectionId | null>;
  get(
    key:
      | 'feature.voice.system_voice'
      | 'feature.voice.deepseek_voice'
      | 'feature.voice.realtime_voice_id'
      | 'feature.voice.realtime_language',
  ): Promise<string>;
  get(key: 'feature.voice.realtime_model_id'): Promise<UniqueModelId | null>;
  get(key: 'feature.voice.realtime_audio_route'): Promise<RealtimeAudioRoute>;
  get(key: 'feature.voice.realtime_delegate_work'): Promise<boolean>;
  get(key: 'feature.voice.realtime_vad_eagerness'): Promise<RealtimeVadEagerness>;
  get(key: 'feature.voice.realtime_noise_reduction'): Promise<RealtimeNoiseReduction>;
  readCached(key: 'feature.voice.background_reading'): boolean;
  readCached(key: 'feature.voice.speech_engine'): VoiceSelectionId | null;
  readCached(key: 'feature.voice.speech_voice_id'): string;
  readCached(key: typeof SPEECH_PLAYBACK_RATE_PREFERENCE): SpeechPlaybackRate;
  subscribeChange(
    key: 'feature.voice.background_reading' | typeof SPEECH_PLAYBACK_RATE_PREFERENCE,
  ): (listener: () => void) => () => void;
};

/**
 * Assembles the host's voice module: the only place that knows which native libraries stand
 * behind each engine. Adding an engine is an adapter plus one entry here.
 */
export function createVoice({
  preference,
  permissions,
  models,
  providers,
  language,
  dictationLanguage,
  transcriptionLanguage,
  getRegion,
  getAgent,
  sessionContext,
}: {
  preference: VoicePreferences;
  permissions: SystemPromptQueue;
  models: Pick<ModelService, 'getById'>;
  providers: Pick<ProviderService, 'getByProviderId' | 'getRotatedApiKey'>;
  language(): AppLanguage;
  dictationLanguage(): AppLanguage;
  transcriptionLanguage(): AppLanguage;
  getRegion(): Promise<NetworkRegion>;
  getAgent(): AgentProtocol;
  sessionContext?: Omit<RealtimeSessionContextDeps, 'getSessionStatus'>;
}) {
  const model = createVoiceModel(getRegion);
  const isBackgroundReadingAllowed = () =>
    preference.readCached('feature.voice.background_reading');

  const bindTranscription = (engine: {
    status(signal: AbortSignal): Promise<VoiceEngineStatus>;
    transcribe(
      uri: string,
      options: AudioTranscriptionOptions & { signal: AbortSignal },
    ): Promise<{ text: string; durationSeconds: number }>;
  }): TranscriptionEngine => ({
    status: engine.status,
    transcribePrivate: engine.transcribe,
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
  const cloud = createCloudVoiceAdapters({
    models,
    providers,
    permissions,
    speechVoiceId: (id) =>
      preference.readCached('feature.voice.speech_engine') === id
        ? preference.readCached('feature.voice.speech_voice_id')
        : '',
  });
  const runtime = createVoiceRuntime({
    engines: {
      transcription: {
        deepseek: bindTranscription(createDeepseekTranscription()),
        sensevoice: bindTranscription(createSenseVoiceTranscription(model)),
        system: bindTranscription(
          createSystemTranscription({ permissions, language: transcriptionLanguage }),
        ),
      },
      dictation: {
        deepseek: bindDictation(createDeepseekDictation(permissions)),
        system: bindDictation(createSystemDictationEngine({ permissions })),
        sensevoice: bindDictation(createSenseVoiceDictationEngine(model, permissions)),
      },
      speech: {
        deepseek: createDeepseekSpeech(() => preference.get('feature.voice.deepseek_voice')),
        system: createSystemSpeechEngine({
          voice: () => preference.get('feature.voice.system_voice'),
        }),
      },
    },
    cloud: {
      ...cloud,
      dictation: (id) => bindDictation(cloud.dictation(id)),
    },
    preference,
    playbackRate: {
      get: () => preference.readCached(SPEECH_PLAYBACK_RATE_PREFERENCE),
      subscribe: preference.subscribeChange(SPEECH_PLAYBACK_RATE_PREFERENCE),
    },
    language,
    dictationLanguage,
    canSpeakInBackground: () => Platform.OS === 'ios' && isBackgroundReadingAllowed(),
    isBackgrounded: () => AppState.currentState === 'background',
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
    onBackground(listener) {
      const subscription = AppState.addEventListener('change', (state) => {
        // A permission dialog the voice action itself opened is not leaving the app.
        if (state === 'background' && !permissions.isPresentingSystemPrompt()) listener();
      });
      return () => subscription.remove();
    },
  });

  const realtime = createRealtimeVoiceController({
    claim: runtime.claimRealtime,
    getAgent,
    ...(sessionContext
      ? {
          resolveSessionContext: (sessionId, signal) =>
            loadRealtimeSessionContext(
              sessionId,
              {
                ...sessionContext,
                getSessionStatus: (id) => getAgent().getSessionStatus(id),
              },
              signal,
            ),
        }
      : {}),
    async resolveSelection(signal) {
      if (!isNativeDuplexAudioAvailable())
        throw new VoiceError('unsupported', 'Realtime calls require native duplex audio.');
      const [id, voiceId, route, delegate, savedLanguage, vadEagerness, noiseReduction] =
        await Promise.all([
          preference.get('feature.voice.realtime_model_id'),
          preference.get('feature.voice.realtime_voice_id'),
          preference.get('feature.voice.realtime_audio_route'),
          preference.get('feature.voice.realtime_delegate_work'),
          preference.get('feature.voice.realtime_language'),
          preference.get('feature.voice.realtime_vad_eagerness'),
          preference.get('feature.voice.realtime_noise_reduction'),
        ]);
      if (!id) throw new VoiceError('not-configured', 'Select a realtime voice model first.');
      const resolvedLanguage =
        savedLanguage === 'auto'
          ? undefined
          : savedLanguage || language().split('-')[0] || undefined;
      return {
        ...(await cloud.resolveRealtime(id, signal)),
        uniqueModelId: id,
        voiceId,
        route,
        delegate,
        language: resolvedLanguage,
        vadEagerness,
        noiseReduction,
      };
    },
    requestMicrophone: (signal) =>
      requireAccess(
        permissions,
        {
          get: getRecordingPermissionsAsync,
          request: requestRecordingPermissionsAsync,
        },
        signal,
      ),
  });

  const unsubscribePreference = preference.subscribeChange('feature.voice.background_reading')(
    () => {
      if (!isBackgroundReadingAllowed()) runtime.revokeBackgroundPlayback();
    },
  );

  return {
    module: { ...runtime.module, localModel: model.module, realtime },
    transcribePrivate: runtime.transcribePrivate,
    async dispose() {
      unsubscribePreference();
      // Stop admission/downloads immediately; runtime joins native recognition before disposal ends.
      await Promise.all([runtime.dispose(), model.dispose(), realtime.end()]);
    },
  };
}
