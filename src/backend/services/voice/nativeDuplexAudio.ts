import { randomUUID } from 'expo-crypto';
import { fromByteArray } from 'react-native-quick-base64';

import { loggerService } from '@/shared/core/logger/LoggerService';

import {
  type DuplexAudioRoute,
  type DuplexLifecycleEvent,
  type DuplexStartOptions,
  getVoiceInput,
} from '../../../../modules/voice-input';

export type PcmSampleRate = 8000 | 16000 | 24000 | 44100 | 48000;

export interface PcmFormat {
  readonly sampleRate: PcmSampleRate;
  readonly channels: 1 | 2;
  readonly bitDepth: 16;
}

export type AudioEncoding = 'pcm16' | 'wav' | 'mp3' | 'opus' | 'ogg';

export interface AudioChunk {
  readonly data: Uint8Array;
  readonly encoding: AudioEncoding;
  readonly pcmFormat?: PcmFormat;
  readonly sampleRate?: number;
}

export interface AudioOutputSink {
  write(chunk: AudioChunk): Promise<void> | void;
  flush(): Promise<void> | void;
  setGain?(gain: number): void;
  finish?(): Promise<void> | void;
  getPlayedDurationMs?(): number;
}

const DEFAULT_PLAYBACK_SAMPLE_RATE = 24000;
const logger = loggerService.withContext('NativeDuplexAudio');
const duplexMethods = [
  'startDuplexAudio',
  'writePlaybackPcm',
  'flushPlayback',
  'getPlaybackProgress',
  'setPlaybackGain',
  'setAudioRoute',
  'setCaptureMuted',
  'stopDuplexAudio',
] as const;

type VoiceInput = NonNullable<ReturnType<typeof getVoiceInput>>;
type DuplexNativeModule = VoiceInput & Required<Pick<VoiceInput, (typeof duplexMethods)[number]>>;

type Listener<T> = (value: T) => void;

export interface NativePcmAudioSink extends AudioOutputSink {
  dispose(): Promise<void>;
}

export interface NativeDuplexAudioSession {
  sink: AudioOutputSink;
  onPcm(listener: Listener<string>): () => void;
  onLevel(listener: Listener<number>): () => void;
  onEvent(listener: Listener<DuplexLifecycleEvent>): () => void;
  setMuted(muted: boolean): Promise<void>;
  setRoute(route: DuplexAudioRoute): Promise<void>;
  stop(): Promise<void>;
}

function getDuplexModule(): DuplexNativeModule | null {
  const native = getVoiceInput();
  return native && duplexMethods.every((method) => typeof native[method] === 'function')
    ? (native as DuplexNativeModule)
    : null;
}

export function isNativeDuplexAudioAvailable(): boolean {
  return getDuplexModule() !== null;
}

async function openNativeAudio(
  {
    mode,
    playbackSampleRate = DEFAULT_PLAYBACK_SAMPLE_RATE,
    route,
  }: Omit<DuplexStartOptions, 'id'>,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const native = getDuplexModule();
  if (!native) throw new Error('Native duplex audio is unavailable');
  const id = randomUUID();
  const cleanups: (() => void)[] = [];
  const started = native.startDuplexAudio({
    id,
    mode,
    playbackSampleRate,
    ...(route && { route }),
  });
  let stopping: Promise<void> | undefined;
  let flushBarrier: Promise<void> | undefined;
  let isFlushing = false;
  let generation = 0;
  let trailingByte: number | undefined;
  let utteranceStartFrame = 0;
  let didFinish = false;

  function abort() {
    void dispose().catch((error) => logger.warn('Native audio abort cleanup failed', { error }));
  }

  const dispose = () => {
    if (!stopping) {
      // A failed native start releases its own resources before rejecting.
      stopping = started.then(
        () => native.stopDuplexAudio(id),
        () => undefined,
      );
      signal?.removeEventListener('abort', abort);
      for (const cleanup of cleanups.splice(0)) cleanup();
    }
    return stopping;
  };

  signal?.addEventListener('abort', abort, { once: true });
  try {
    await started;
    signal?.throwIfAborted();
  } catch (error) {
    await dispose().catch((cleanupError) =>
      logger.warn('Native audio startup cleanup failed', { error: cleanupError }),
    );
    throw error;
  }

  const sink: NativePcmAudioSink = {
    async write(chunk) {
      const barrier = flushBarrier;
      if (isFlushing) await barrier;
      if (stopping || barrier !== flushBarrier) return;
      const { pcmFormat } = chunk;
      if (
        chunk.encoding !== 'pcm16' ||
        (pcmFormat && (pcmFormat.channels !== 1 || pcmFormat.bitDepth !== 16)) ||
        (pcmFormat?.sampleRate ?? chunk.sampleRate ?? playbackSampleRate) !== playbackSampleRate
      ) {
        throw new Error(`Native playback requires ${playbackSampleRate} Hz mono PCM16`);
      }

      let bytes = chunk.data;
      if (trailingByte !== undefined) {
        bytes = new Uint8Array(chunk.data.length + 1);
        bytes[0] = trailingByte;
        bytes.set(chunk.data, 1);
      }
      const alignedLength = bytes.length - (bytes.length % 2);
      trailingByte = bytes[alignedLength];
      if (alignedLength === 0) return;
      if (didFinish) {
        utteranceStartFrame = native.getPlaybackProgress(id, generation).playedFrames;
        didFinish = false;
      }
      const pcm = alignedLength === bytes.length ? bytes : bytes.subarray(0, alignedLength);
      await native.writePlaybackPcm(id, generation, fromByteArray(pcm));
    },
    flush() {
      if (stopping) return;
      const previous = isFlushing ? flushBarrier : undefined;
      const requestedGeneration = ++generation;
      isFlushing = true;
      trailingByte = undefined;
      utteranceStartFrame = 0;
      didFinish = false;
      const flushNative = async () => {
        if (stopping) return;
        const nativeGeneration = await native.flushPlayback(id);
        if (generation === requestedGeneration) {
          generation = nativeGeneration;
          isFlushing = false;
        }
      };
      flushBarrier = previous ? previous.then(flushNative, flushNative) : flushNative();
      return flushBarrier;
    },
    setGain(gain) {
      if (stopping) return;
      void native
        .setPlaybackGain(id, Math.max(0, Math.min(1, gain)))
        .catch((error) => logger.warn('Native playback gain could not be set', { error }));
    },
    getPlayedDurationMs() {
      if (stopping || isFlushing) return 0;
      const { playedFrames } = native.getPlaybackProgress(id, generation);
      return ((playedFrames - utteranceStartFrame) * 1000) / playbackSampleRate;
    },
    async finish() {
      const barrier = flushBarrier;
      if (isFlushing) await barrier;
      for (;;) {
        if (stopping || barrier !== flushBarrier) return;
        if (trailingByte !== undefined) throw new Error('Incomplete PCM16 sample at end of stream');
        if (native.getPlaybackProgress(id, generation).pendingFrames === 0) {
          didFinish = true;
          return;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      }
    },
    dispose,
  };
  return { native, id, sink, cleanups, isStopping: () => stopping !== undefined };
}

export async function createNativePcmAudioSink(
  options: { sampleRate?: PcmSampleRate; signal?: AbortSignal } = {},
): Promise<NativePcmAudioSink> {
  const { sink } = await openNativeAudio(
    { mode: 'playback', playbackSampleRate: options.sampleRate },
    options.signal,
  );
  options.signal?.throwIfAborted();
  return sink;
}

function subscribe<T>(listeners: Set<Listener<T>>, listener: Listener<T>) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function createNativeDuplexAudioSession(
  options: {
    playbackSampleRate?: PcmSampleRate;
    route?: DuplexAudioRoute;
    signal?: AbortSignal;
  } = {},
): Promise<NativeDuplexAudioSession> {
  const { native, id, sink, cleanups, isStopping } = await openNativeAudio(
    { mode: 'duplex', playbackSampleRate: options.playbackSampleRate, route: options.route },
    options.signal,
  );
  const pcmListeners = new Set<Listener<string>>();
  const levelListeners = new Set<Listener<number>>();
  const eventListeners = new Set<Listener<DuplexLifecycleEvent>>();
  try {
    options.signal?.throwIfAborted();
    const capture = native.addListener('duplexPcm', (event) => {
      if (event.id !== id || isStopping()) return;
      for (const listener of pcmListeners) listener(event.pcmBase64);
      for (const listener of levelListeners) listener(event.level);
    });
    cleanups.push(() => capture.remove());
    const lifecycle = native.addListener('duplexEvent', (event) => {
      if (event.id !== id || isStopping()) return;
      for (const listener of eventListeners) listener(event);
    });
    cleanups.push(() => lifecycle.remove());
  } catch (error) {
    await sink
      .dispose()
      .catch((cleanupError) =>
        logger.warn('Native audio subscription cleanup failed', { error: cleanupError }),
      );
    throw error;
  }
  cleanups.push(() => {
    pcmListeners.clear();
    levelListeners.clear();
    eventListeners.clear();
  });
  return {
    sink,
    onPcm: (listener) => subscribe(pcmListeners, listener),
    onLevel: (listener) => subscribe(levelListeners, listener),
    onEvent: (listener) => subscribe(eventListeners, listener),
    async setMuted(muted) {
      if (!isStopping()) await native.setCaptureMuted(id, muted);
    },
    async setRoute(route) {
      if (!isStopping()) await native.setAudioRoute(id, route);
    },
    stop: sink.dispose,
  };
}
