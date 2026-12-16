import {
  formatApiHost,
  getBaseUrl,
  withoutTrailingApiVersion,
} from '@cherrystudio/ai-runtime/provider';
import {
  createElevenLabsTtsAdapter,
  createMiniMaxTtsAdapter,
  createOpenAiSttBatchAdapter,
  createOpenAiTtsAdapter,
  createVolcengineTtsAdapter,
  normalizeVoiceBaseUrl,
} from '@cherrystudio/voice-runtime/adapters';
import { getVoiceVendor, supportsSpeechVoice } from '@cherrystudio/voice-runtime/catalog';
import {
  VoiceRuntimeError,
  type VoiceCredential,
  type VoiceTransportDeps,
  type VoiceVendorId,
} from '@cherrystudio/voice-runtime/contracts';
import { discoverVoiceVoices } from '@cherrystudio/voice-runtime/discovery';
import { File } from 'expo-file-system';
import { fetch as expoFetch } from 'expo/fetch';

import type { ModelService } from '@/backend/data/services/ModelService';
import type { ProviderService } from '@/backend/data/services/ProviderService';
import { VoiceError, type SpeechVoice, type VoiceEngineStatus } from '@/shared/contracts/voice';
import { ErrorCode, isDataApiError } from '@/shared/data/api/errors';
import { ENDPOINT_TYPE, type UniqueModelId } from '@/shared/data/types/model';
import {
  getProviderVoiceVendor,
  getRealtimeVoiceVendor,
  supportsCloudVoiceModel,
  type CloudVoiceCapability,
} from '@/shared/utils/voiceModelSupport';

import { getVoiceInput } from '../../../../modules/voice-input';
import type { DictationEngine, SpeechEngine } from './engines';
import type { SystemPromptQueue } from './microphoneAccess';
import { createRecordedDictationEngine } from './recordedDictation';
import { playSpeechChunks } from './speechPlayback';
import { splitSpeechText } from './speechText';

const PCM_SAMPLE_RATE = 24000;
const WAV_HEADER_BYTES = 44;

function wrapSpeechPcmAsWave(chunks: readonly Uint8Array[], byteLength: number): Uint8Array {
  if (byteLength === 0 || byteLength % 2 !== 0) {
    throw new VoiceError('failed', 'The provider returned invalid speech audio.');
  }
  const wav = new Uint8Array(WAV_HEADER_BYTES + byteLength);
  const header = new DataView(wav.buffer);
  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, wav.length - 8, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, PCM_SAMPLE_RATE, true);
  header.setUint32(28, PCM_SAMPLE_RATE * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, byteLength, true);
  let offset = WAV_HEADER_BYTES;
  for (const chunk of chunks) {
    wav.set(chunk, offset);
    offset += chunk.length;
  }
  return wav;
}

type CloudVoiceDependencies = {
  models: Pick<ModelService, 'getById'>;
  providers: Pick<ProviderService, 'getByProviderId' | 'getRotatedApiKey'>;
  permissions: SystemPromptQueue;
  speechVoiceId(id: UniqueModelId): string | Promise<string>;
  transport?: VoiceTransportDeps;
};

export type CloudVoiceAdapters = ReturnType<typeof createCloudVoiceAdapters>;

function createSpeechAdapter(
  vendor: VoiceVendorId,
  credential: VoiceCredential,
  transport: VoiceTransportDeps,
) {
  switch (vendor) {
    case 'openai':
    case 'openai-compatible':
      return createOpenAiTtsAdapter(credential, transport, vendor);
    case 'elevenlabs':
      return createElevenLabsTtsAdapter(credential, transport);
    case 'minimax':
      return createMiniMaxTtsAdapter(credential, transport);
    case 'volcengine':
      return createVolcengineTtsAdapter(credential, transport);
    case 'gemini':
      throw new VoiceError('unsupported', 'Gemini speech synthesis is unavailable.');
  }
}

function providerVoiceError(error: unknown, signal: AbortSignal): never {
  signal.throwIfAborted();
  if (error instanceof VoiceRuntimeError) {
    if (error.code === 'invalid-voice') {
      throw new VoiceError('invalid-voice', 'The provider voice is unavailable.', { cause: error });
    }
    if (error.code === 'unauthorized' || error.code === 'invalid-config') {
      throw new VoiceError('provider-not-configured', 'Check the selected voice provider.', {
        cause: error,
      });
    }
  }
  throw error;
}

export function createCloudVoiceAdapters({
  models,
  providers,
  permissions,
  speechVoiceId,
  transport = { fetch: expoFetch as unknown as typeof fetch },
}: CloudVoiceDependencies) {
  async function getTarget(
    id: UniqueModelId,
    capability: CloudVoiceCapability,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const model = await models.getById(id);
    if (!model?.isEnabled || model.isHidden) return undefined;
    const provider = await providers.getByProviderId(model.providerId).catch((error: unknown) => {
      if (isDataApiError(error) && error.code === ErrorCode.NOT_FOUND) return undefined;
      throw error;
    });
    signal.throwIfAborted();
    if (!provider?.isEnabled) return undefined;
    const vendor =
      capability === 'realtime'
        ? getRealtimeVoiceVendor(provider)
        : getProviderVoiceVendor(provider);
    if (!vendor || !supportsCloudVoiceModel(vendor, model, capability)) return undefined;

    const modelId = model.apiModelId ?? model.modelId;
    const configuredHeaders = provider.settings.extraHeaders;
    const headers = new Headers(configuredHeaders);
    const endpoint =
      vendor === 'minimax'
        ? ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS
        : capability === 'dictation'
          ? ENDPOINT_TYPE.OPENAI_AUDIO_TRANSCRIPTION
          : capability === 'speech'
            ? ENDPOINT_TYPE.OPENAI_TEXT_TO_SPEECH
            : undefined;
    const baseUrl = getBaseUrl(provider, endpoint).trim();
    const appId = headers.get('x-api-app-id') ?? headers.get('x-api-app-key') ?? undefined;
    const accessToken = headers.get('x-api-access-key') ?? headers.get('x-api-key') ?? undefined;
    const hasEnabledKey = provider.apiKeys.some((key) => key.isEnabled);
    if (
      !baseUrl ||
      !(
        hasEnabledKey ||
        (vendor === 'openai-compatible' && provider.authOptional) ||
        (vendor === 'volcengine' && accessToken)
      ) ||
      (vendor === 'volcengine' &&
        (capability === 'realtime' || modelId === 'seed-tts-1.1') &&
        !appId)
    )
      return undefined;
    return {
      provider,
      vendor,
      modelId,
      modelName: model.name,
      baseUrl,
      configuredHeaders,
      headers,
      appId,
      accessToken,
    };
  }

  async function connect(id: UniqueModelId, capability: CloudVoiceCapability, signal: AbortSignal) {
    const target = await getTarget(id, capability, signal);
    if (!target) {
      throw new VoiceError('provider-not-configured', 'The selected voice model is unavailable.');
    }
    const {
      provider,
      vendor,
      modelId,
      modelName,
      baseUrl,
      configuredHeaders,
      headers,
      appId,
      accessToken,
    } = target;
    const apiKey = (await providers.getRotatedApiKey(provider.id)).trim();
    signal.throwIfAborted();
    const normalizedBaseUrl =
      vendor === 'openai' && capability === 'realtime'
        ? normalizeVoiceBaseUrl(baseUrl, getVoiceVendor(vendor).defaultBaseUrl, vendor)
        : baseUrl;
    const credential: VoiceCredential = {
      apiKey,
      baseUrl:
        vendor === 'elevenlabs' || vendor === 'minimax'
          ? withoutTrailingApiVersion(normalizedBaseUrl)
          : (vendor === 'openai' || vendor === 'openai-compatible'
              ? formatApiHost(normalizedBaseUrl)
              : normalizedBaseUrl
            ).replace(/#$/, ''),
      headers: configuredHeaders,
      ...(vendor === 'volcengine' && {
        appId,
        accessToken,
        // The v3 endpoint selects Seed 2.0 by resource header, independent of the model ID.
        resourceId:
          headers.get('x-api-resource-id') ??
          (capability === 'speech' &&
          (modelId === 'seed-tts-2.0' || modelId === 'doubao-tts-bigmodel')
            ? 'seed-tts-2.0'
            : undefined),
      }),
    };
    return { vendor, modelId, modelName, credential };
  }

  async function status(
    id: UniqueModelId,
    capability: 'dictation' | 'speech',
    signal: AbortSignal,
  ): Promise<VoiceEngineStatus> {
    if (capability === 'dictation' && !getVoiceInput()) return 'unsupported';
    return (await getTarget(id, capability, signal)) ? 'ready' : 'needs-service';
  }

  async function listVoices(
    id: UniqueModelId,
    capability: 'speech' | 'realtime',
    signal: AbortSignal,
  ): Promise<SpeechVoice[]> {
    const { vendor, credential, modelId } = await connect(id, capability, signal);
    try {
      const voices = await discoverVoiceVoices({ vendorId: vendor, credential, signal }, transport);
      signal.throwIfAborted();
      return voices
        .filter((voice) => {
          if (capability === 'speech' && !supportsSpeechVoice(vendor, modelId, voice.id)) {
            return false;
          }
          if (!voice.capabilities) return true;
          return capability === 'realtime'
            ? voice.capabilities.includes('realtime-s2s')
            : voice.capabilities.includes('tts-batch') || voice.capabilities.includes('tts-stream');
        })
        .map(({ id, name, language }) => ({ id, name, language }));
    } catch (error) {
      providerVoiceError(error, signal);
    }
  }

  return {
    listVoices,
    resolveRealtime: (id: UniqueModelId, signal: AbortSignal) => connect(id, 'realtime', signal),
    dictation(id: UniqueModelId): DictationEngine {
      return {
        status: (signal) => status(id, 'dictation', signal),
        start: (input) =>
          createRecordedDictationEngine(
            permissions,
            (signal) => status(id, 'dictation', signal),
            async (signal) => ({
              async recognize(uri) {
                const { vendor, credential, modelId } = await connect(id, 'dictation', signal);
                if (vendor !== 'openai' && vendor !== 'openai-compatible') {
                  throw new VoiceError(
                    'unsupported',
                    'The selected provider cannot transcribe audio.',
                  );
                }
                const audio = await new File(uri).bytes();
                signal.throwIfAborted();
                try {
                  const adapter = createOpenAiSttBatchAdapter(credential, transport, vendor);
                  const result = await adapter.transcribe({
                    audio,
                    mimeType: 'audio/wav',
                    model: modelId,
                    language: input.language.split('-')[0],
                    signal,
                  });
                  return result.text;
                } catch (error) {
                  providerVoiceError(error, signal);
                }
              },
              async release() {},
            }),
          ).start(input),
      };
    },
    speech(id: UniqueModelId): SpeechEngine {
      return {
        status: (signal) => status(id, 'speech', signal),
        listVoices: (_language, signal) => listVoices(id, 'speech', signal),
        async speak(input) {
          const { text, voiceId, signal } = input;
          const chunks = splitSpeechText(text, 1000, 140);
          if (!chunks.length) return;
          const { vendor, modelId, credential } = await connect(id, 'speech', signal);
          const catalog = getVoiceVendor(vendor);
          const defaultVoice =
            catalog.builtinModels.find((model) => model.id === modelId)?.defaultVoiceId ??
            catalog.builtinModels.find((model) => model.capabilities.includes('tts-batch'))
              ?.defaultVoiceId;
          const selectedVoice =
            (voiceId ?? (await speechVoiceId(id))) ||
            (vendor === 'openai' && /^tts-1(?:$|-)/i.test(modelId) ? 'alloy' : defaultVoice);
          if (!selectedVoice) throw new VoiceError('invalid-voice', 'Select a speech voice.');
          const adapter = createSpeechAdapter(vendor, credential, transport);
          try {
            await playSpeechChunks(chunks, input, async (text, requestSignal) => {
              const pcm: Uint8Array[] = [];
              let byteLength = 0;
              for await (const audio of adapter.synthesizeStream({
                text,
                model: modelId,
                voiceId: selectedVoice,
                format: 'pcm16',
                sampleRate: PCM_SAMPLE_RATE,
                signal: requestSignal,
              })) {
                pcm.push(audio.data);
                byteLength += audio.data.length;
              }
              return wrapSpeechPcmAsWave(pcm, byteLength);
            });
          } catch (error) {
            providerVoiceError(error, signal);
          }
        },
      };
    },
  };
}
