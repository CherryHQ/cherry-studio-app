import {
  createDashScopeSttStreamSession,
  createOpenAiRealtimeSttSession,
  createOpenAiSttBatchAdapter,
  createVolcengineSttStreamSession,
} from '@cherrystudio/voice-runtime/adapters';
import {
  VoiceRuntimeError,
  type SttStreamSession,
  type SttTranscriptEvent,
  type VoiceCredential,
  type WebSocketFactory,
  type WebSocketLike,
} from '@cherrystudio/voice-runtime/contracts';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { File } from 'expo-file-system';
import { toByteArray } from 'react-native-quick-base64';

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  VoiceError,
  type AudioTranscriptionOptions,
  type VoiceStreamingSttVendor,
} from '@/shared/contracts/voice';
import { resolveAudioImportMediaType } from '@/shared/utils/audioFileTypes';
import type { AppLanguage } from '@/shared/utils/languages';

import { getVoiceInput } from '../../../../modules/voice-input';
import type { DictationEngine } from './engines';
import { requireAccess, type SystemPromptQueue } from './microphoneAccess';
import { createNativeDuplexAudioSession, isNativeDuplexAudioAvailable } from './nativeDuplexAudio';
import { encodeOpenAiRealtimeEvent } from './openAiWebRtcSession';
import { createRecordedDictationEngine } from './recordedDictation';
import { transcribeAudioChunks } from './transcribeAudioChunks';
import { toVoiceError, voiceAccountResolver, voiceFetch } from './voiceAccountResolver';

export const cloudDictationVendors = [
  'openai',
  'volcengine',
  'dashscope',
  'openai-compatible',
] as const;
type BatchVendor = 'openai' | 'openai-compatible';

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
  encode,
}: {
  onClose?: () => void;
  onMessage?: (data: string) => void;
  encode?: (data: string) => string;
} = {}): WebSocketFactory {
  return (url, options) => {
    // On React Native request headers are the third constructor argument.
    const Socket = WebSocket as unknown as NativeWebSocket;
    const headers = { ...options?.headers };
    const isOpenAiRealtime = 'OpenAI-Beta' in headers;
    delete headers['OpenAI-Beta'];
    const socket = new Socket(url, options?.protocols, { headers });
    if (onClose) socket.addEventListener('close', onClose);
    if (onMessage)
      socket.addEventListener('message', (event) => {
        if (typeof event.data === 'string') onMessage(event.data);
      });
    if (isOpenAiRealtime || encode) {
      const send = socket.send.bind(socket);
      socket.send = (data) => {
        if (typeof data !== 'string') {
          send(data);
          return;
        }
        if (
          isOpenAiRealtime &&
          (data.startsWith('{"type":"session.update"') ||
            data.startsWith('{"type":"transcription_session.update"'))
        ) {
          send(encodeOpenAiRealtimeEvent(JSON.parse(data)));
        } else {
          send(encode ? encode(data) : data);
        }
      };
    }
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

export function createCloudSttSession(
  vendorId: VoiceStreamingSttVendor,
  credential: VoiceCredential,
  {
    model,
    language,
    onControl,
  }: {
    model?: string;
    language: AppLanguage;
    onControl?: (event: string) => void;
  },
): SttStreamSession {
  const ready = Promise.withResolvers<void>();
  void ready.promise.catch(() => undefined);
  const listeners = new Set<(event: SttTranscriptEvent) => void>();
  let closed = false;
  const deps = {
    createWebSocket: createVoiceSocket({
      onClose() {
        if (closed) return;
        const error = new VoiceRuntimeError('network', 'The transcription socket closed.');
        ready.reject(error);
        for (const listener of listeners) listener({ type: 'error', error });
      },
      onMessage(raw) {
        let message: { type?: string; header?: { event?: string } };
        try {
          message = JSON.parse(raw);
        } catch {
          ready.reject(new VoiceRuntimeError('protocol', 'The transcription event was invalid.'));
          return;
        }
        const event = message.header?.event ?? message.type;
        if (!event) return;
        if (
          event === 'task-started' ||
          event === 'session.updated' ||
          event === 'transcription_session.updated'
        )
          ready.resolve();
        onControl?.(event);
      },
    }),
  };
  const languageCode = language.split('-')[0];
  const session =
    vendorId === 'openai'
      ? createOpenAiRealtimeSttSession({ credential, model, language: languageCode }, deps)
      : vendorId === 'dashscope'
        ? createDashScopeSttStreamSession({ credential, model, language: languageCode }, deps)
        : createVolcengineSttStreamSession({ credential, language }, deps);
  return {
    ...session,
    close() {
      closed = true;
      return session.close();
    },
    async connect(signal) {
      const unsubscribe = session.subscribe((event) => {
        if (event.type === 'error') ready.reject(event.error);
      });
      try {
        await session.connect(signal);
        if (vendorId !== 'volcengine')
          await (signal ? raceAbort(ready.promise, signal) : ready.promise);
      } finally {
        unsubscribe();
      }
    },
    subscribe(listener) {
      let previousResult = '';
      listeners.add(listener);
      const unsubscribe = session.subscribe((event) => {
        if (vendorId !== 'volcengine' || event.type === 'error') {
          listener(event);
          return;
        }
        // Doubao can send all earlier utterances again in each result.
        const text = event.text.startsWith(previousResult)
          ? event.text.slice(previousResult.length).trimStart()
          : event.text;
        if (event.type === 'final') previousResult = event.text;
        if (text) listener({ ...event, text });
      });
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },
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
  vendorId: (typeof cloudDictationVendors)[number],
  permissions: SystemPromptQueue,
  model: () => string | undefined,
): DictationEngine {
  const status: DictationEngine['status'] = async (signal) => {
    const available =
      vendorId === 'openai-compatible' ? getVoiceInput() : isNativeDuplexAudioAvailable();
    if (!available) return 'unsupported';
    return (await voiceAccountResolver.isVoiceConfigured(vendorId, signal))
      ? 'ready'
      : 'needs-service';
  };
  if (vendorId === 'openai-compatible') {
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

  return {
    status,
    async start({ language, signal, onText, onLevel, onTranscribing }) {
      await requireCallMicrophone(permissions, signal);
      const credential = await voiceAccountResolver.requireVoiceCredential(vendorId, signal);
      const decode = createVoicePcmDecoder(vendorId);
      const final = Promise.withResolvers<void>();
      // Startup errors can occur before the session result is returned to the caller.
      void final.promise.catch(() => undefined);
      const attempt = new AbortController();
      const linked = linkAbortSignals([signal, attempt.signal]);
      let stopTimer: ReturnType<typeof setTimeout> | undefined;
      let stopping = false;
      let closing = false;
      let committedText = '';
      let partial = '';
      let isSpeaking = false;
      let pendingEndpoints = 0;
      const complete = () => final.resolve();
      const fail = (error: unknown) => {
        attempt.abort(error);
        final.reject(error);
      };
      const onAbort = () => fail(signal.reason);
      const stt = createCloudSttSession(vendorId, credential, {
        model: model(),
        language,
        onControl(event) {
          if (event === 'task-finished' && stopping) complete();
          if (event === 'input_audio_buffer.speech_started') isSpeaking = true;
          if (event === 'input_audio_buffer.committed') {
            isSpeaking = false;
            pendingEndpoints++;
          }
        },
      });
      signal.addEventListener('abort', onAbort, { once: true });
      const unsubscribe = stt.subscribe((event) => {
        if (event.type === 'error') {
          fail(event.error);
          return;
        }
        if (event.type === 'final') {
          committedText = [committedText, event.text].filter(Boolean).join(' ');
          partial = '';
          pendingEndpoints = Math.max(0, pendingEndpoints - 1);
        } else {
          partial = event.text;
        }
        onText([committedText, partial].filter(Boolean).join(' '));
        if (stopping && event.type === 'final' && vendorId !== 'dashscope' && !pendingEndpoints)
          complete();
      });
      let audio: Awaited<ReturnType<typeof createNativeDuplexAudioSession>> | undefined;
      async function cleanup() {
        closing = true;
        clearTimeout(stopTimer);
        unsubscribe();
        signal.removeEventListener('abort', onAbort);
        linked.dispose();
        try {
          await stt.close();
        } finally {
          await audio?.stop();
        }
      }
      const connectTimer = setTimeout(
        () => fail(new VoiceRuntimeError('timeout', 'The transcription connection timed out.')),
        15_000,
      );
      try {
        await stt.connect(linked.signal);
        linked.signal.throwIfAborted();
        audio = await createNativeDuplexAudioSession({
          playbackSampleRate: 24000,
          signal: linked.signal,
        });
        audio.onLevel(onLevel);
        audio.onPcm((base64) => {
          if (stopping) return;
          try {
            stt.sendPcm(decode(base64));
          } catch (error) {
            fail(error);
          }
        });
        audio.onEvent((event) => {
          if (event.type === 'interrupted')
            fail(new VoiceError('failed', 'Microphone capture was interrupted.'));
        });
        linked.signal.throwIfAborted();
      } catch (error) {
        await cleanup();
        signal.throwIfAborted();
        throw toVoiceError(error, 'Cloud dictation could not start.');
      } finally {
        clearTimeout(connectTimer);
      }
      const result = final.promise
        .then(() => {
          signal.throwIfAborted();
          const text = committedText.trim();
          if (!text) throw new VoiceError('no-speech', 'No speech was recognized.');
          return text;
        })
        .catch((error: unknown) => {
          signal.throwIfAborted();
          throw toVoiceError(error, 'Cloud dictation failed.');
        })
        .finally(cleanup);
      return {
        result,
        stop() {
          if (stopping || closing) return;
          stopping = true;
          onTranscribing?.();
          stopTimer = setTimeout(() => {
            if (partial || pendingEndpoints)
              fail(new VoiceRuntimeError('timeout', 'The final transcript did not arrive.'));
            else complete();
          }, 5000);
          void audio?.stop().catch(fail);
          try {
            if (vendorId !== 'openai' || isSpeaking) stt.commit();
            else if (!pendingEndpoints && !partial) complete();
          } catch (error) {
            fail(error);
          }
        },
      };
    },
  };
}
