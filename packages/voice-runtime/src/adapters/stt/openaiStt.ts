import { getVoiceVendor } from '../../catalog/vendors';
import {
  isAbortError,
  mapHttpStatusToVoiceErrorCode,
  VoiceRuntimeError,
} from '../../contracts/errors';
import type {
  SttBatchAdapter,
  SttBatchInput,
  SttBatchResult,
  SttStreamSession,
  SttTranscriptEvent,
  VoiceTransportDeps,
  WebSocketLike,
  WebSocketMessageEventLike,
} from '../../contracts/sessions';
import type { VoiceCredential, VoiceVendorId } from '../../contracts/vendors';
import { encodeBase64 } from '../../internal/base64';
import {
  buildHeaders,
  readErrorNote,
  requireApiKey,
  resolveFetch,
  resolveOpenAiBaseUrl,
} from '../../internal/http';
import { openWebSocket, resolveWebSocketFactory, toWebSocketUrl } from '../internal/wsHelper';

interface OpenAiTranscriptionJson {
  readonly text?: string;
  readonly language?: string;
  readonly duration?: number;
}

export function createOpenAiSttBatchAdapter(
  credential: VoiceCredential,
  deps?: VoiceTransportDeps,
  vendorId: Extract<VoiceVendorId, 'openai' | 'openai-compatible'> = 'openai',
): SttBatchAdapter {
  const vendor = getVoiceVendor(vendorId);
  const baseUrl = resolveOpenAiBaseUrl(credential.baseUrl, vendor.defaultBaseUrl, vendorId);

  return {
    async transcribe(input: SttBatchInput): Promise<SttBatchResult> {
      if (input.signal?.aborted) {
        throw new VoiceRuntimeError('aborted', 'Transcription aborted.', { vendorId });
      }
      const apiKey = credential.apiKey?.trim();
      if (vendorId === 'openai' && !apiKey) {
        throw new VoiceRuntimeError('invalid-config', 'Missing API key for openai.', { vendorId });
      }

      const fn = resolveFetch(deps?.fetch);
      const form = new FormData();
      const copy = new Uint8Array(input.audio);
      form.append(
        'file',
        new Blob([copy], { type: input.mimeType }),
        input.filename ?? 'speech.wav',
      );
      form.append('model', input.model ?? 'gpt-4o-mini-transcribe');
      form.append('response_format', 'json');
      if (input.language) form.append('language', input.language);
      if (input.prompt) form.append('prompt', input.prompt);

      const headers = buildHeaders(
        apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
        credential.headers,
      );

      let response: Response;
      try {
        response = await fn(`${baseUrl}/audio/transcriptions`, {
          method: 'POST',
          headers,
          body: form,
          signal: input.signal,
        });
      } catch (error) {
        if (isAbortError(error) || input.signal?.aborted) {
          throw new VoiceRuntimeError('aborted', 'Transcription aborted.', {
            vendorId,
            cause: error,
          });
        }
        throw new VoiceRuntimeError('network', `Network error calling ${vendorId} STT.`, {
          vendorId,
          cause: error,
        });
      }

      if (!response.ok) {
        const note = await readErrorNote(response);
        throw new VoiceRuntimeError(
          mapHttpStatusToVoiceErrorCode(response.status),
          note || `${vendorId} STT returned HTTP ${response.status}`,
          { statusCode: response.status, vendorId },
        );
      }

      const bodyText = await response.text();
      try {
        const parsed = JSON.parse(bodyText) as OpenAiTranscriptionJson;
        if (typeof parsed.text === 'string') {
          return {
            text: parsed.text.trim(),
            ...(parsed.language ? { language: parsed.language } : {}),
            ...(typeof parsed.duration === 'number' ? { durationSeconds: parsed.duration } : {}),
          };
        }
      } catch {
        // Some OpenAI-compatible servers return text/plain.
        return { text: bodyText.trim() };
      }

      throw new VoiceRuntimeError('protocol', `${vendorId} STT returned an unexpected response.`, {
        vendorId,
      });
    },
  };
}

export interface OpenAiRealtimeSttOptions {
  readonly credential: VoiceCredential;
  readonly model?: string;
  readonly language?: string;
  readonly prompt?: string;
}

interface OpenAiSttServerEvent {
  readonly type?: string;
  readonly delta?: string;
  readonly transcript?: string;
  readonly error?: { readonly message?: string; readonly code?: string };
}

export function createOpenAiRealtimeSttSession(
  options: OpenAiRealtimeSttOptions,
  deps?: VoiceTransportDeps,
): SttStreamSession {
  const vendor = getVoiceVendor('openai');
  const apiKey = requireApiKey(options.credential, 'openai');
  const baseUrl = resolveOpenAiBaseUrl(options.credential.baseUrl, vendor.defaultBaseUrl, 'openai');
  const wsUrl = `${toWebSocketUrl(baseUrl)}/realtime?intent=transcription`;
  const wsFactory = resolveWebSocketFactory(deps?.createWebSocket);

  const listeners = new Set<(event: SttTranscriptEvent) => void>();
  let ws: WebSocketLike | null = null;
  let partialText = '';
  let closed = false;

  const emit = (event: SttTranscriptEvent) => {
    for (const listener of listeners) listener(event);
  };

  const handleMessage = (event: WebSocketMessageEventLike) => {
    if (typeof event.data !== 'string') return;
    let payload: OpenAiSttServerEvent;
    try {
      payload = JSON.parse(event.data) as OpenAiSttServerEvent;
    } catch {
      return;
    }
    if (payload.type === 'conversation.item.input_audio_transcription.delta' && payload.delta) {
      partialText += payload.delta;
      emit({ type: 'partial', text: partialText });
    } else if (
      payload.type === 'conversation.item.input_audio_transcription.completed' &&
      typeof payload.transcript === 'string'
    ) {
      partialText = '';
      emit({ type: 'final', text: payload.transcript.trim(), isEndpoint: true });
    } else if (payload.type === 'error') {
      emit({
        type: 'error',
        error: new VoiceRuntimeError(
          'protocol',
          payload.error?.message || 'OpenAI streaming transcription error.',
          { vendorId: 'openai' },
        ),
      });
    }
  };

  const handleError = (event: unknown) => {
    if (closed) return;
    emit({
      type: 'error',
      error: new VoiceRuntimeError('network', 'OpenAI streaming STT socket error.', {
        vendorId: 'openai',
        cause: event,
      }),
    });
  };

  return {
    async connect(signal?: AbortSignal) {
      closed = false;
      partialText = '';
      const socket = wsFactory(wsUrl, {
        headers: buildHeaders({ Authorization: `Bearer ${apiKey}` }, options.credential.headers),
      });
      ws = socket;
      await openWebSocket(socket, 'openai', signal);
      socket.addEventListener('message', handleMessage);
      socket.addEventListener('error', handleError);

      socket.send(
        JSON.stringify({
          type: 'session.update',
          session: {
            type: 'transcription',
            audio: {
              input: {
                format: { type: 'audio/pcm', rate: 24000 },
                transcription: {
                  model: options.model ?? 'gpt-4o-mini-transcribe',
                  ...(options.language ? { language: options.language } : {}),
                  ...(options.prompt ? { prompt: options.prompt } : {}),
                },
                turn_detection: {
                  type: 'server_vad',
                  threshold: 0.5,
                  prefix_padding_ms: 300,
                  silence_duration_ms: 500,
                },
              },
            },
          },
        }),
      );
    },
    sendPcm(pcm16: Uint8Array) {
      if (!ws || closed || pcm16.byteLength === 0) return;
      ws.send(
        JSON.stringify({
          type: 'input_audio_buffer.append',
          audio: encodeBase64(pcm16),
        }),
      );
    },
    commit() {
      if (!ws || closed) return;
      ws.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
    },
    async close() {
      closed = true;
      const socket = ws;
      ws = null;
      if (!socket) return;
      socket.removeEventListener('message', handleMessage);
      socket.removeEventListener('error', handleError);
      try {
        socket.close(1000, 'closed');
      } catch {
        // Ignore socket close error.
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
