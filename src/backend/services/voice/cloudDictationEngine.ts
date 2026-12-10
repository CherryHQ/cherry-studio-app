import { createOpenAiSttBatchAdapter } from '@cherrystudio/voice-runtime/adapters';
import type {
  VoiceCredential,
  WebSocketFactory,
  WebSocketLike,
} from '@cherrystudio/voice-runtime/contracts';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { File } from 'expo-file-system';
import { toByteArray } from 'react-native-quick-base64';

import { VoiceError, type AudioTranscriptionOptions } from '@/shared/contracts/voice';
import { resolveAudioImportMediaType } from '@/shared/utils/audioFileTypes';
import type { AppLanguage } from '@/shared/utils/languages';

import { getVoiceInput } from '../../../../modules/voice-input';
import type { DictationEngine } from './engines';
import { requireAccess, type SystemPromptQueue } from './microphoneAccess';
import { createRecordedDictationEngine } from './recordedDictation';
import { transcribeAudioChunks } from './transcribeAudioChunks';
import { toVoiceError, voiceAccountResolver, voiceFetch } from './voiceAccountResolver';

export const cloudDictationVendors = ['openai', 'openai-compatible'] as const;
type BatchVendor = (typeof cloudDictationVendors)[number];

export function requireCallMicrophone(permissions: SystemPromptQueue, signal: AbortSignal) {
  return requireAccess(
    permissions,
    {
      get: getRecordingPermissionsAsync,
      request: requestRecordingPermissionsAsync,
    },
    signal,
  );
}

type NativeWebSocket = new (
  url: string,
  protocols?: string[],
  options?: { headers?: Record<string, string> },
) => WebSocketLike;

export function createVoiceSocket({
  onClose,
  onMessage,
}: {
  onClose?: () => void;
  onMessage?: (data: string) => void;
} = {}): WebSocketFactory {
  return (url, options) => {
    // On React Native request headers are the third constructor argument.
    const Socket = WebSocket as unknown as NativeWebSocket;
    const socket = new Socket(url, options?.protocols, { headers: options?.headers });
    if (onClose) socket.addEventListener('close', onClose);
    if (onMessage)
      socket.addEventListener('message', (event) => {
        if (typeof event.data === 'string') onMessage(event.data);
      });
    return socket;
  };
}

/** Native capture is PCM16 mono at 16 kHz. OpenAI's PCM input expects 24 kHz. */
export function createVoicePcmDecoder(vendorId: string) {
  if (vendorId !== 'openai') return toByteArray;
  let previous: number | undefined;
  // Positions in thirds of an input sample, relative to the last input sample.
  let position = 0;
  return (base64: string) => {
    const bytes = toByteArray(base64);
    const usableBytes = bytes.byteLength & ~1;
    const input = new DataView(bytes.buffer, bytes.byteOffset, usableBytes);
    const inputSamples = usableBytes >> 1;
    const output = new Uint8Array((Math.ceil(inputSamples * 1.5) + 1) * 2);
    const pcm = new DataView(output.buffer);
    let written = 0;
    for (let offset = 0; offset < usableBytes; offset += 2) {
      const sample = input.getInt16(offset, true);
      if (previous === undefined) {
        previous = sample;
        continue;
      }
      while (position < 3) {
        pcm.setInt16(written, previous + ((sample - previous) * position) / 3, true);
        written += 2;
        position += 2;
      }
      position -= 3;
      previous = sample;
    }
    return output.subarray(0, written);
  };
}

function createBatchRecognizer(
  vendorId: BatchVendor,
  credential: VoiceCredential,
  signal: AbortSignal,
  model?: string,
  language?: AppLanguage,
) {
  const adapter = createOpenAiSttBatchAdapter(credential, { fetch: voiceFetch }, vendorId);
  return async (uri: string) => {
    signal.throwIfAborted();
    const file = new File(uri);
    if (!file.exists) throw new VoiceError('file-unavailable', 'The recording is unavailable.');
    if (file.size > 25_000_000)
      throw new VoiceError('file-too-large', 'The voice service accepts at most 25 MB per upload.');
    const audio = await file.bytes();
    signal.throwIfAborted();
    try {
      const result = await adapter.transcribe({
        audio,
        filename: file.name,
        mimeType: resolveAudioImportMediaType(file.name, file.type),
        language: language?.split('-')[0],
        model: model || (vendorId === 'openai-compatible' ? 'whisper-1' : undefined),
        signal,
      });
      signal.throwIfAborted();
      return result.text;
    } catch (error) {
      signal.throwIfAborted();
      throw toVoiceError(error, 'Cloud transcription failed.');
    }
  };
}

export function createCloudTranscriptionEngine(
  vendorId: BatchVendor,
  model: () => string | undefined,
  language: () => AppLanguage,
) {
  return {
    async status(signal: AbortSignal) {
      if (!getVoiceInput()?.decodeAudioChunk) return 'unsupported' as const;
      return (await voiceAccountResolver.isVoiceConfigured(vendorId, signal))
        ? ('ready' as const)
        : ('needs-service' as const);
    },
    async transcribe(uri: string, options: AudioTranscriptionOptions & { signal: AbortSignal }) {
      const credential = await voiceAccountResolver.requireVoiceCredential(
        vendorId,
        options.signal,
      );
      return transcribeAudioChunks(
        uri,
        createBatchRecognizer(vendorId, credential, options.signal, model(), language()),
        options,
      );
    },
  };
}

export function createCloudDictationEngine(
  vendorId: BatchVendor,
  permissions: SystemPromptQueue,
  model: () => string | undefined,
): DictationEngine {
  const status: DictationEngine['status'] = async (signal) => {
    if (!getVoiceInput()) return 'unsupported';
    return (await voiceAccountResolver.isVoiceConfigured(vendorId, signal))
      ? 'ready'
      : 'needs-service';
  };
  return {
    status,
    start(input) {
      return createRecordedDictationEngine(permissions, status, async (signal) => ({
        recognize: createBatchRecognizer(
          vendorId,
          await voiceAccountResolver.requireVoiceCredential(vendorId, signal),
          signal,
          model(),
          input.language,
        ),
        release: async () => undefined,
      })).start(input);
    },
  };
}
