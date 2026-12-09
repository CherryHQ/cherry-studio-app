import {
  createOpenAiRealtimeProtocolDriver,
  createOpenAiWebRtcOfferExchange,
  type OpenAiRealtimeSessionOptions,
} from '@cherrystudio/voice-runtime/adapters';
import {
  VoiceRuntimeError,
  type RealtimeVoiceEvent,
  type RealtimeVoiceSession,
} from '@cherrystudio/voice-runtime/contracts';
import { setAudioModeAsync } from 'expo-audio';

import { raceAbort } from '@/backend/utils/raceAbort';
import { VoiceError, type VoiceCallRoute } from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { voiceFetch } from './voiceAccountResolver';

const PCM_FORMAT = { type: 'audio/pcm', rate: 24000 };
const logger = loggerService.withContext('OpenAIWebRtcSession');

type SessionUpdate = {
  type: string;
  session?: {
    voice?: string;
    instructions?: string;
    tools?: unknown[];
    turn_detection?: { type: string };
    input_audio_transcription?: { model: string };
  };
};

function offerFetch(model: string): typeof fetch {
  return (url, init) => {
    const headers = new Headers(init?.headers);
    headers.delete('content-type');
    const body = new FormData();
    body.append('sdp', init?.body as string);
    body.append('session', JSON.stringify({ type: 'realtime', model }));
    return voiceFetch(String(url).split('?')[0]!, { ...init, headers, body });
  };
}

/** The package driver also serves beta endpoints. Cherry Mobile uses the GA session shape. */
export function encodeOpenAiRealtimeEvent(event: SessionUpdate): string {
  if (!event.session || !['session.update', 'transcription_session.update'].includes(event.type))
    return JSON.stringify(event);

  const isTranscription = event.type === 'transcription_session.update';
  const { voice, instructions, tools, turn_detection, input_audio_transcription } = event.session;
  const input = { format: PCM_FORMAT, transcription: input_audio_transcription, turn_detection };
  return JSON.stringify({
    type: 'session.update',
    session: isTranscription
      ? { type: 'transcription', audio: { input } }
      : {
          type: 'realtime',
          output_modalities: ['audio'],
          audio: { input, output: { format: PCM_FORMAT, voice } },
          instructions,
          tools,
        },
  });
}

type WebRtcModule = typeof import('react-native-webrtc');
type WebRtcVoiceSession = RealtimeVoiceSession & {
  setMuted(muted: boolean): Promise<void>;
  setRoute(route: VoiceCallRoute): Promise<void>;
  onLevel(listener: (level: number) => void): () => void;
};

export function createOpenAiWebRtcSession(
  options: OpenAiRealtimeSessionOptions & { route: VoiceCallRoute; muted: boolean },
): WebRtcVoiceSession {
  const listeners = new Set<(event: RealtimeVoiceEvent) => void>();
  const emit = (event: RealtimeVoiceEvent) => listeners.forEach((listener) => listener(event));
  const controller = new AbortController();
  let peer: InstanceType<WebRtcModule['RTCPeerConnection']> | undefined;
  let stream: Awaited<ReturnType<WebRtcModule['mediaDevices']['getUserMedia']>> | undefined;
  let channel: ReturnType<NonNullable<typeof peer>['createDataChannel']> | undefined;
  let routeChanged = false;
  let closing: Promise<void> | undefined;
  let responding = false;
  let playing = false;

  function send(payload: string) {
    if (channel?.readyState === 'open') channel.send(payload);
  }

  const driver = createOpenAiRealtimeProtocolDriver(options, (payload) => {
    const event = payload as SessionUpdate;
    // WebRTC owns the server-side playout clock and truncates when its output buffer is cleared.
    if (
      event.type === 'conversation.item.truncate' ||
      (event.type === 'response.cancel' && !responding)
    )
      return;
    send(encodeOpenAiRealtimeEvent(event));
  });
  const unsubscribe = driver.subscribe((event) => {
    if (event.type === 'phase' && event.phase === 'listening' && playing) return;
    emit(event);
  });

  async function setRoute(route: VoiceCallRoute) {
    if (route === 'bluetooth')
      throw new VoiceError('unsupported', 'Explicit Bluetooth routing is unavailable in WebRTC.');
    routeChanged = true;
    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: route === 'earpiece',
    });
  }

  function releaseTracks(localStream: NonNullable<typeof stream>) {
    for (const track of localStream.getTracks()) track.stop();
    localStream.release();
  }

  return {
    async connect(signal = controller.signal) {
      signal.throwIfAborted();
      controller.signal.throwIfAborted();
      const { RTCPeerConnection, mediaDevices } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- defer native WebRTC until call startup
        require('react-native-webrtc') as WebRtcModule;
      const onAbort = () => controller.abort(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      const active = controller.signal;
      try {
        await setRoute(options.route);
        active.throwIfAborted();
        const connection = new RTCPeerConnection();
        peer = connection;
        const data = connection.createDataChannel('oai-events', { ordered: true });
        channel = data;

        let accept!: () => void;
        let reject!: (error: VoiceRuntimeError) => void;
        const ready = new Promise<void>((resolve, fail) => {
          accept = resolve;
          reject = fail;
        });
        // The channel can fail during negotiation, before the final readiness wait is attached.
        void ready.catch(() => undefined);
        let connected = false;
        const reportFailure = (error: VoiceRuntimeError) => {
          if (active.aborted) return;
          if (connected) emit({ type: 'error', error });
          else reject(error);
        };
        const fail = () =>
          reportFailure(new VoiceRuntimeError('network', 'OpenAI WebRTC connection lost.'));
        connection.addEventListener('connectionstatechange', () => {
          if (['failed', 'disconnected', 'closed'].includes(connection.connectionState)) fail();
        });
        data.addEventListener('close', fail);
        data.addEventListener('error', fail);
        data.addEventListener('open', () => driver.sendSessionUpdate());
        data.addEventListener('message', ({ data: message }) => {
          if (typeof message !== 'string' || active.aborted) return;
          let event: { type: string };
          try {
            event = JSON.parse(message);
          } catch {
            reportFailure(
              new VoiceRuntimeError('protocol', 'OpenAI sent an invalid WebRTC event.'),
            );
            return;
          }
          if (event.type === 'error' && !connected) {
            reportFailure(
              new VoiceRuntimeError(
                'protocol',
                'OpenAI rejected the WebRTC session configuration.',
              ),
            );
            return;
          }
          if (event.type === 'response.created') responding = true;
          if (event.type === 'response.done') responding = false;
          if (event.type === 'output_audio_buffer.started') {
            playing = true;
            emit({ type: 'phase', phase: 'speaking' });
          }
          if (
            event.type === 'output_audio_buffer.stopped' ||
            event.type === 'output_audio_buffer.cleared'
          ) {
            playing = false;
            if (!responding) emit({ type: 'phase', phase: 'listening' });
          }
          driver.handleServerMessage(message);
          if (event.type === 'session.updated') {
            connected = true;
            accept();
          }
        });

        const constraints = {
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            googEchoCancellation: true,
            googNoiseSuppression: true,
          },
          video: false,
        } as Parameters<typeof mediaDevices.getUserMedia>[0];
        const microphone = mediaDevices.getUserMedia(constraints).then((localStream) => {
          if (active.aborted) {
            releaseTracks(localStream);
            active.throwIfAborted();
          }
          return localStream;
        });
        stream = await raceAbort(microphone, active);
        for (const track of stream.getAudioTracks()) {
          track.enabled = !options.muted;
          connection.addTrack(track, stream);
        }
        const offer = await raceAbort(connection.createOffer(), active);
        await raceAbort(connection.setLocalDescription(offer), active);
        const model = options.model ?? 'gpt-realtime';
        const sdp = await createOpenAiWebRtcOfferExchange(
          options.credential,
          model,
          offer.sdp,
          { fetch: offerFetch(model) },
          active,
        );
        await raceAbort(connection.setRemoteDescription({ type: 'answer', sdp }), active);
        await raceAbort(ready, active);
        await setRoute(options.route);
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    },
    // Microphone samples travel over the WebRTC media track.
    sendAudio: () => undefined,
    sendText: driver.sendText,
    interrupt() {
      if (!responding && !playing) return;
      driver.interrupt();
      if (playing) send(JSON.stringify({ type: 'output_audio_buffer.clear' }));
    },
    submitToolResult: driver.submitToolResult,
    async setMuted(muted) {
      for (const track of stream?.getAudioTracks() ?? []) track.enabled = !muted;
    },
    setRoute,
    onLevel(listener) {
      const sender =
        peer?.getSenders().find((entry) => entry.track?.kind === 'audio') ?? peer?.getSenders()[0];
      if (!sender) return () => undefined;
      const audioSender = sender;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let stopped = false;
      async function sample() {
        const stats: Map<string, { type: string; kind?: string; audioLevel?: number }> =
          await audioSender.getStats();
        if (stopped) return;
        for (const report of stats.values()) {
          if (report.type === 'media-source' && report.kind === 'audio') {
            listener(report.audioLevel ?? 0);
            break;
          }
        }
        timer = setTimeout(poll, 100);
      }
      function poll() {
        void sample().catch(() => {
          if (!stopped) logger.warn('WebRTC microphone level is unavailable');
        });
      }
      poll();
      return () => {
        stopped = true;
        clearTimeout(timer);
      };
    },
    close() {
      closing ??= (async () => {
        controller.abort();
        unsubscribe();
        try {
          if (stream) releaseTracks(stream);
        } finally {
          try {
            channel?.close();
          } finally {
            peer?.close();
            if (routeChanged)
              await setAudioModeAsync({
                allowsRecording: false,
                shouldRouteThroughEarpiece: false,
              });
          }
        }
      })();
      return closing;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
