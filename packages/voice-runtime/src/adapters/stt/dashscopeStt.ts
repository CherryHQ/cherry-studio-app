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
import { buildHeaders, normalizeBaseUrl, requireApiKey } from '../../internal/http';
import { openWebSocket, resolveWebSocketFactory, toWebSocketUrl } from '../internal/wsHelper';

export interface DashScopeSttStreamOptions {
  readonly credential: VoiceCredential;
  readonly model?: string;
  readonly language?: string;
  readonly sampleRate?: 16000;
}

interface DashScopeInferenceEvent {
  readonly header?: {
    readonly event?: string;
    readonly error_code?: string;
    readonly error_message?: string;
  };
  readonly payload?: {
    readonly output?: {
      readonly sentence?: {
        readonly text?: string;
        readonly sentence_end?: boolean;
      };
    };
  };
}

export function createDashScopeSttStreamSession(
  options: DashScopeSttStreamOptions,
  deps?: VoiceTransportDeps,
): SttStreamSession {
  const vendor = getVoiceVendor('dashscope');
  const apiKey = requireApiKey(options.credential, 'dashscope');
  const fallbackBase =
    (options.credential.region && vendor.regionalBaseUrls?.[options.credential.region]) ??
    vendor.defaultBaseUrl;
  const baseUrl = normalizeBaseUrl(options.credential.baseUrl, fallbackBase, 'dashscope');
  const wsUrl = `${toWebSocketUrl(baseUrl)}/api-ws/v1/inference/`;
  const wsFactory = resolveWebSocketFactory(deps?.createWebSocket);

  const listeners = new Set<(event: SttTranscriptEvent) => void>();
  let ws: WebSocketLike | null = null;
  let taskId = '';
  let closed = false;

  const emit = (event: SttTranscriptEvent) => {
    for (const listener of listeners) listener(event);
  };

  const handleMessage = (event: WebSocketMessageEventLike) => {
    if (typeof event.data !== 'string') return;
    let payload: DashScopeInferenceEvent;
    try {
      payload = JSON.parse(event.data) as DashScopeInferenceEvent;
    } catch {
      return;
    }
    const eventName = payload.header?.event;
    if (eventName === 'task-failed') {
      emit({
        type: 'error',
        error: new VoiceRuntimeError(
          'protocol',
          payload.header?.error_message || 'DashScope ASR task failed.',
          { vendorId: 'dashscope' },
        ),
      });
      return;
    }
    if (eventName === 'result-generated') {
      const sentence = payload.payload?.output?.sentence;
      const text = sentence?.text?.trim();
      if (!text) return;
      const isFinal = Boolean(sentence?.sentence_end);
      emit({
        type: isFinal ? 'final' : 'partial',
        text,
        isEndpoint: isFinal,
      });
    }
  };

  const handleError = (event: unknown) => {
    if (closed) return;
    emit({
      type: 'error',
      error: new VoiceRuntimeError('network', 'DashScope ASR socket error.', {
        vendorId: 'dashscope',
        cause: event,
      }),
    });
  };

  return {
    async connect(signal?: AbortSignal) {
      closed = false;
      taskId = globalThis.crypto.randomUUID().replace(/-/g, '');
      const socket = wsFactory(wsUrl, {
        headers: buildHeaders({ Authorization: `Bearer ${apiKey}` }, options.credential.headers),
      });
      socket.binaryType = 'arraybuffer';
      ws = socket;
      await openWebSocket(socket, 'dashscope', signal);
      socket.addEventListener('message', handleMessage);
      socket.addEventListener('error', handleError);

      socket.send(
        JSON.stringify({
          header: {
            action: 'run-task',
            task_id: taskId,
            streaming: 'duplex',
          },
          payload: {
            task_group: 'audio',
            task: 'asr',
            function: 'recognition',
            model: options.model ?? 'fun-asr-realtime',
            parameters: {
              format: 'pcm',
              sample_rate: options.sampleRate ?? 16000,
              ...(options.language ? { language_hints: [options.language] } : {}),
            },
            input: {},
          },
        }),
      );
    },
    sendPcm(pcm16: Uint8Array) {
      if (!ws || closed || pcm16.byteLength === 0) return;
      ws.send(pcm16);
    },
    commit() {
      if (!ws || closed || !taskId) return;
      ws.send(
        JSON.stringify({
          header: {
            action: 'finish-task',
            task_id: taskId,
            streaming: 'duplex',
          },
          payload: { input: {} },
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
