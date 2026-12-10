import { getVoiceVendor } from '../../catalog/vendors';
import { VoiceRuntimeError } from '../../contracts/errors';
import type {
  SttStreamSession,
  SttTranscriptEvent,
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

export interface VolcengineSttStreamOptions {
  readonly credential: VoiceCredential;
  readonly language?: string;
  readonly sampleRate?: 16000;
}

interface VolcengineAsrServerPayload {
  readonly result?: {
    readonly text?: string;
    readonly utterances?: readonly { readonly text?: string; readonly definite?: boolean }[];
  };
  readonly error?: string;
  readonly message?: string;
}

export function createVolcengineSttStreamSession(
  options: VolcengineSttStreamOptions,
  deps?: VoiceTransportDeps,
): SttStreamSession {
  const vendor = getVoiceVendor('volcengine');
  const appId = options.credential.appId?.trim();
  const accessToken = options.credential.accessToken?.trim() || options.credential.apiKey?.trim();
  if (!appId || !accessToken) {
    throw new VoiceRuntimeError(
      'invalid-config',
      'Volcengine streaming ASR requires appId and accessToken.',
      { vendorId: 'volcengine' },
    );
  }

  const baseUrl = normalizeBaseUrl(options.credential.baseUrl, vendor.defaultBaseUrl, 'volcengine');
  const wsUrl = `${toWebSocketUrl(baseUrl)}/api/v3/sauc/bigmodel`;
  const resourceId = options.credential.resourceId?.trim() || 'volc.bigasr.sauc.duration';
  const wsFactory = resolveWebSocketFactory(deps?.createWebSocket);

  const listeners = new Set<(event: SttTranscriptEvent) => void>();
  let ws: WebSocketLike | null = null;
  let closed = false;
  let seq = 1;
  let previousFinalText = '';

  const emit = (event: SttTranscriptEvent) => {
    for (const listener of listeners) listener(event);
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
            : new VoiceRuntimeError('protocol', 'Invalid Volcengine ASR frame.', {
                vendorId: 'volcengine',
                cause: error,
              }),
      });
      return;
    }

    if (frame.messageType === VolcMessageType.ERROR_RESPONSE) {
      const text = new TextDecoder().decode(frame.payload);
      emit({
        type: 'error',
        error: new VoiceRuntimeError(
          'protocol',
          text || `Volcengine ASR error ${frame.errorCode ?? ''}`.trim(),
          { vendorId: 'volcengine', statusCode: frame.errorCode },
        ),
      });
      return;
    }

    if (frame.serialization !== VolcSerialization.JSON || frame.payload.byteLength === 0) {
      return;
    }

    const payload = decodeVolcJsonPayload<VolcengineAsrServerPayload>(frame.payload);
    const rawText = payload.result?.text?.trim();
    if (!rawText) return;

    const isDefinite =
      (frame.flags & 0x3) === VolcMessageFlags.LAST_NO_SEQUENCE ||
      (frame.flags & 0x3) === VolcMessageFlags.LAST_NEG_SEQUENCE ||
      Boolean(payload.result?.utterances?.some((u) => u.definite));

    // Volcengine SAUC may repeat previously finalized utterances as a prefix.
    const text = rawText.startsWith(previousFinalText)
      ? rawText.slice(previousFinalText.length).trimStart()
      : rawText;
    if (isDefinite) previousFinalText = rawText;
    if (!text) return;

    emit({
      type: isDefinite ? 'final' : 'partial',
      text,
      isEndpoint: isDefinite,
    });
  };

  const handleError = (event: unknown) => {
    if (closed) return;
    emit({
      type: 'error',
      error: new VoiceRuntimeError('network', 'Volcengine streaming ASR socket error.', {
        vendorId: 'volcengine',
        cause: event,
      }),
    });
  };

  return {
    async connect(signal?: AbortSignal) {
      closed = false;
      seq = 1;
      previousFinalText = '';
      const socket = wsFactory(wsUrl, {
        headers: buildHeaders(
          {
            'X-Api-App-Key': appId,
            'X-Api-Access-Key': accessToken,
            'X-Api-Resource-Id': resourceId,
            'X-Api-Connect-Id': globalThis.crypto.randomUUID(),
          },
          options.credential.headers,
        ),
      });
      socket.binaryType = 'arraybuffer';
      ws = socket;
      await openWebSocket(socket, 'volcengine', signal);
      socket.addEventListener('message', handleMessage);
      socket.addEventListener('error', handleError);

      socket.send(
        encodeVolcJsonFrame({
          messageType: VolcMessageType.FULL_CLIENT_REQUEST,
          flags: VolcMessageFlags.POS_SEQUENCE,
          sequence: seq++,
          json: {
            user: { uid: 'cherry-mobile' },
            audio: {
              format: 'pcm',
              rate: options.sampleRate ?? 16000,
              bits: 16,
              channel: 1,
            },
            request: {
              model_name: 'bigmodel',
              enable_itn: true,
              enable_punc: true,
              show_utterances: true,
              ...(options.language ? { language: options.language } : {}),
            },
          },
        }),
      );
    },
    sendPcm(pcm16: Uint8Array) {
      if (!ws || closed || pcm16.byteLength === 0) return;
      ws.send(
        encodeVolcFrame({
          messageType: VolcMessageType.AUDIO_ONLY_REQUEST,
          flags: VolcMessageFlags.POS_SEQUENCE,
          serialization: VolcSerialization.RAW,
          compression: VolcCompression.NONE,
          sequence: seq++,
          payload: pcm16,
        }),
      );
    },
    commit() {
      if (!ws || closed) return;
      ws.send(
        encodeVolcFrame({
          messageType: VolcMessageType.AUDIO_ONLY_REQUEST,
          flags: VolcMessageFlags.LAST_NEG_SEQUENCE,
          serialization: VolcSerialization.RAW,
          compression: VolcCompression.NONE,
          sequence: -seq,
          payload: new Uint8Array(0),
        }),
      );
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
        // Ignore close error.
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
