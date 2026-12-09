import { getVoiceVendor } from '../../catalog/vendors';
import { VoiceRuntimeError } from '../../contracts/errors';
import type {
  RealtimeVoiceEvent,
  RealtimeVoiceSession,
  VoiceTransportDeps,
  WebSocketLike,
  WebSocketMessageEventLike,
} from '../../contracts/sessions';
import type { VoiceCredential } from '../../contracts/vendors';
import { buildHeaders, normalizeBaseUrl } from '../../internal/http';
import {
  decodeVolcFrame,
  decodeVolcJsonPayload,
  encodeVolcFrame,
  encodeVolcJsonFrame,
  VolcCompression,
  VolcMessageFlags,
  VolcMessageType,
  VolcSerialization,
} from '../internal/volcengineProtocol';
import {
  normalizeWsBinaryData,
  openWebSocket,
  resolveWebSocketFactory,
  toWebSocketUrl,
} from '../internal/wsHelper';

export const VolcRealtimeEvent = {
  START_CONNECTION: 1,
  FINISH_CONNECTION: 2,
  CONNECTION_STARTED: 50,
  CONNECTION_FAILED: 51,
  CONNECTION_FINISHED: 52,
  START_SESSION: 100,
  FINISH_SESSION: 102,
  SESSION_STARTED: 150,
  SESSION_FINISHED: 152,
  SESSION_FAILED: 153,
  TASK_REQUEST: 200,
  CHAT_TEXT_QUERY: 501,
  TTS_SENTENCE_START: 350,
  TTS_SENTENCE_END: 351,
  TTS_RESPONSE: 352,
  TTS_ENDED: 359,
  ASR_INFO: 450,
  ASR_RESPONSE: 451,
  ASR_ENDED: 459,
  CHAT_RESPONSE: 550,
  CHAT_ENDED: 559,
} as const;

export interface VolcengineRealtimeSessionOptions {
  readonly credential: VoiceCredential;
  readonly voiceId?: string;
  readonly instructions?: string;
  readonly botName?: string;
}

interface VolcDialoguePayload {
  readonly content?: string;
  readonly text?: string;
  readonly results?: readonly { readonly text?: string; readonly is_interim?: boolean }[];
  readonly error?: string;
}

export function createVolcengineRealtimeSession(
  options: VolcengineRealtimeSessionOptions,
  deps?: VoiceTransportDeps,
): RealtimeVoiceSession {
  const vendor = getVoiceVendor('volcengine');
  const appId = options.credential.appId?.trim();
  const accessToken = options.credential.accessToken?.trim() || options.credential.apiKey?.trim();
  if (!appId || !accessToken) {
    throw new VoiceRuntimeError(
      'invalid-config',
      'Volcengine Realtime requires appId and accessToken.',
      { vendorId: 'volcengine' },
    );
  }

  const baseUrl = normalizeBaseUrl(options.credential.baseUrl, vendor.defaultBaseUrl, 'volcengine');
  const wsUrl = `${toWebSocketUrl(baseUrl)}/api/v3/realtime/dialogue`;
  const resourceId = options.credential.resourceId?.trim() || 'volc.speech.dialog';
  const wsFactory = resolveWebSocketFactory(deps?.createWebSocket);

  const listeners = new Set<(event: RealtimeVoiceEvent) => void>();
  let ws: WebSocketLike | null = null;
  let sessionId = '';
  let closed = false;
  let assistantText = '';

  const emit = (event: RealtimeVoiceEvent) => {
    for (const listener of listeners) listener(event);
  };

  const sendStartSession = (socket: WebSocketLike) => {
    socket.send(
      encodeVolcJsonFrame({
        messageType: VolcMessageType.FULL_CLIENT_REQUEST,
        flags: VolcMessageFlags.WITH_EVENT,
        event: VolcRealtimeEvent.START_SESSION,
        sessionId,
        json: {
          asr: {
            extra: { end_smooth_window_ms: 1500 },
          },
          tts: {
            speaker: options.voiceId ?? 'zh_female_vv_uranus_bigtts',
            audio_config: {
              channel: 1,
              format: 'pcm_s16le',
              sample_rate: 24000,
            },
          },
          dialog: {
            bot_name: options.botName ?? 'Cherry',
            ...(options.instructions ? { system_role: options.instructions } : {}),
          },
        },
      }),
    );
  };

  const handleMessage = (event: WebSocketMessageEventLike) => {
    const bytes = normalizeWsBinaryData(event.data);
    if (!bytes) return;
    let frame;
    try {
      frame = decodeVolcFrame(bytes);
    } catch (error) {
      emit({
        type: 'error',
        error:
          error instanceof VoiceRuntimeError
            ? error
            : new VoiceRuntimeError('protocol', 'Invalid Volcengine Realtime frame.', {
                vendorId: 'volcengine',
                cause: error,
              }),
      });
      return;
    }

    if (frame.messageType === VolcMessageType.ERROR_RESPONSE) {
      const message = new TextDecoder().decode(frame.payload);
      emit({
        type: 'error',
        error: new VoiceRuntimeError(
          'protocol',
          message || `Volcengine Realtime error ${frame.errorCode ?? ''}`.trim(),
          { vendorId: 'volcengine', statusCode: frame.errorCode },
        ),
      });
      return;
    }

    if (frame.event === VolcRealtimeEvent.CONNECTION_STARTED && ws) {
      sendStartSession(ws);
      return;
    }
    if (frame.event === VolcRealtimeEvent.SESSION_STARTED) {
      emit({ type: 'phase', phase: 'listening' });
      return;
    }
    if (
      frame.event === VolcRealtimeEvent.CONNECTION_FAILED ||
      frame.event === VolcRealtimeEvent.SESSION_FAILED
    ) {
      const payload = frame.payload.byteLength
        ? decodeVolcJsonPayload<VolcDialoguePayload>(frame.payload)
        : {};
      emit({
        type: 'error',
        error: new VoiceRuntimeError(
          'protocol',
          payload.error || 'Volcengine Realtime session failed.',
          { vendorId: 'volcengine' },
        ),
      });
      emit({ type: 'phase', phase: 'error' });
      return;
    }

    if (frame.event === VolcRealtimeEvent.ASR_INFO) {
      assistantText = '';
      emit({ type: 'barge_in', stage: 'confirmed' });
      emit({ type: 'phase', phase: 'listening' });
      return;
    }

    if (frame.event === VolcRealtimeEvent.ASR_RESPONSE && frame.payload.byteLength > 0) {
      const payload = decodeVolcJsonPayload<VolcDialoguePayload>(frame.payload);
      const result = payload.results?.[0];
      if (result?.text) {
        emit({
          type: 'user_transcript',
          text: result.text,
          final: !result.is_interim,
        });
      }
      return;
    }

    if (frame.event === VolcRealtimeEvent.ASR_ENDED) {
      emit({ type: 'phase', phase: 'thinking' });
      return;
    }

    if (frame.event === VolcRealtimeEvent.CHAT_RESPONSE && frame.payload.byteLength > 0) {
      const payload = decodeVolcJsonPayload<VolcDialoguePayload>(frame.payload);
      const delta = payload.content ?? '';
      if (delta) {
        assistantText += delta;
        emit({
          type: 'assistant_transcript',
          delta,
          fullText: assistantText,
          final: false,
        });
      }
      return;
    }

    if (frame.event === VolcRealtimeEvent.CHAT_ENDED) {
      if (assistantText) {
        emit({
          type: 'assistant_transcript',
          delta: '',
          fullText: assistantText,
          final: true,
        });
      }
      assistantText = '';
      return;
    }

    if (frame.event === VolcRealtimeEvent.TTS_RESPONSE && frame.payload.byteLength > 0) {
      emit({ type: 'phase', phase: 'speaking' });
      emit({
        type: 'audio',
        chunk: {
          data: frame.payload,
          encoding: 'pcm16',
          sampleRate: 24000,
          pcmFormat: { sampleRate: 24000, channels: 1, bitDepth: 16 },
        },
      });
      return;
    }

    if (frame.event === VolcRealtimeEvent.TTS_ENDED) {
      emit({ type: 'turn_complete' });
      emit({ type: 'phase', phase: 'listening' });
    }
  };

  const handleError = (event: unknown) => {
    if (closed) return;
    emit({
      type: 'error',
      error: new VoiceRuntimeError('network', 'Volcengine Realtime socket error.', {
        vendorId: 'volcengine',
        cause: event,
      }),
    });
    emit({ type: 'phase', phase: 'error' });
  };

  const handleClose = () => {
    if (closed) return;
    closed = true;
    emit({ type: 'phase', phase: 'closed' });
  };

  return {
    async connect(signal?: AbortSignal) {
      closed = false;
      assistantText = '';
      sessionId = globalThis.crypto.randomUUID();
      emit({ type: 'phase', phase: 'connecting' });
      const socket = wsFactory(wsUrl, {
        headers: buildHeaders(
          {
            'X-Api-App-ID': appId,
            'X-Api-Access-Key': accessToken,
            'X-Api-Resource-Id': resourceId,
            'X-Api-App-Key': 'PlgvMymc7f3tQnJ6',
            'X-Api-Connect-Id': globalThis.crypto.randomUUID(),
          },
          options.credential.headers,
        ),
      });
      socket.binaryType = 'arraybuffer';
      ws = socket;
      try {
        await openWebSocket(socket, 'volcengine', signal);
      } catch (error) {
        ws = null;
        emit({ type: 'phase', phase: 'error' });
        throw error;
      }
      socket.addEventListener('message', handleMessage);
      socket.addEventListener('error', handleError);
      socket.addEventListener('close', handleClose);

      socket.send(
        encodeVolcJsonFrame({
          messageType: VolcMessageType.FULL_CLIENT_REQUEST,
          flags: VolcMessageFlags.WITH_EVENT,
          event: VolcRealtimeEvent.START_CONNECTION,
          json: {},
        }),
      );
    },
    sendAudio(pcm16: Uint8Array) {
      if (!ws || closed || pcm16.byteLength === 0) return;
      ws.send(
        encodeVolcFrame({
          messageType: VolcMessageType.AUDIO_ONLY_REQUEST,
          flags: VolcMessageFlags.WITH_EVENT,
          serialization: VolcSerialization.RAW,
          compression: VolcCompression.NONE,
          event: VolcRealtimeEvent.TASK_REQUEST,
          sessionId,
          payload: pcm16,
        }),
      );
    },
    sendText(text: string) {
      const trimmed = text.trim();
      if (!ws || closed || !trimmed) return;
      ws.send(
        encodeVolcJsonFrame({
          messageType: VolcMessageType.FULL_CLIENT_REQUEST,
          flags: VolcMessageFlags.WITH_EVENT,
          event: VolcRealtimeEvent.CHAT_TEXT_QUERY,
          sessionId,
          json: { content: trimmed },
        }),
      );
      emit({ type: 'phase', phase: 'thinking' });
    },
    interrupt() {
      assistantText = '';
      emit({ type: 'barge_in', stage: 'confirmed' });
      emit({ type: 'phase', phase: 'interrupted' });
    },
    submitToolResult() {
      // Volcengine Realtime handles turn dialogue server-side without client tool schemas.
    },
    async close() {
      closed = true;
      const socket = ws;
      ws = null;
      if (socket) {
        try {
          if (socket.readyState === 1) {
            socket.send(
              encodeVolcJsonFrame({
                messageType: VolcMessageType.FULL_CLIENT_REQUEST,
                flags: VolcMessageFlags.WITH_EVENT,
                event: VolcRealtimeEvent.FINISH_SESSION,
                sessionId,
                json: {},
              }),
            );
            socket.send(
              encodeVolcJsonFrame({
                messageType: VolcMessageType.FULL_CLIENT_REQUEST,
                flags: VolcMessageFlags.WITH_EVENT,
                event: VolcRealtimeEvent.FINISH_CONNECTION,
                json: {},
              }),
            );
          }
        } catch {
          // Best-effort teardown frames.
        }
        socket.removeEventListener('message', handleMessage);
        socket.removeEventListener('error', handleError);
        socket.removeEventListener('close', handleClose);
        try {
          socket.close(1000, 'closed');
        } catch {
          // Ignore close error.
        }
      }
      emit({ type: 'phase', phase: 'closed' });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
