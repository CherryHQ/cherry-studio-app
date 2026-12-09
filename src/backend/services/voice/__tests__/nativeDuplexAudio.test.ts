import type { AudioChunk } from '@cherrystudio/voice-runtime/contracts';

import {
  type DuplexLifecycleEvent,
  type DuplexPcmEvent,
  getVoiceInput,
} from '../../../../../modules/voice-input';
import {
  createNativeDuplexAudioSession,
  createNativePcmAudioSink,
  isNativeDuplexAudioAvailable,
} from '../nativeDuplexAudio';

jest.mock('react-native-quick-base64', () => jest.requireActual('base64-js'));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'duplex-1' }));
jest.mock('../../../../../modules/voice-input', () => ({ getVoiceInput: jest.fn() }));

const chunk = (...bytes: number[]): AudioChunk => ({
  data: Uint8Array.from(bytes),
  encoding: 'pcm16',
});

function setup() {
  const subscriptions = { duplexPcm: jest.fn(), duplexEvent: jest.fn() };
  const addListener = jest.fn(
    (
      name: keyof typeof subscriptions,
      _listener: (event: DuplexPcmEvent | DuplexLifecycleEvent) => void,
    ) => ({ remove: subscriptions[name] }),
  );
  const native = {
    addListener,
    startDuplexAudio: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
    writePlaybackPcm: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
    flushPlayback: jest.fn<Promise<number>, []>().mockResolvedValue(1),
    getPlaybackProgress: jest.fn(() => ({ playedFrames: 0, pendingFrames: 0 })),
    setPlaybackGain: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
    setAudioRoute: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
    setCaptureMuted: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
    stopDuplexAudio: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
  };
  jest.mocked(getVoiceInput).mockReturnValue(native as unknown as ReturnType<typeof getVoiceInput>);
  function emit(name: keyof typeof subscriptions, event: DuplexPcmEvent | DuplexLifecycleEvent) {
    addListener.mock.calls.find(([eventName]) => eventName === name)?.[1](event);
  }
  return { native, subscriptions, emit };
}

it('detects older binaries without the new playback interface', async () => {
  jest.mocked(getVoiceInput).mockReturnValue(null);
  expect(isNativeDuplexAudioAvailable()).toBe(false);
  const { native } = setup();
  expect(isNativeDuplexAudioAvailable()).toBe(true);
  jest.mocked(getVoiceInput).mockReturnValue({
    ...native,
    getPlaybackProgress: undefined,
  } as unknown as ReturnType<typeof getVoiceInput>);
  expect(isNativeDuplexAudioAvailable()).toBe(false);
  await expect(createNativePcmAudioSink()).rejects.toThrow('Native duplex audio is unavailable');
});

it('starts playback without capture, encodes PCM, forwards clamped gain, and disposes once', async () => {
  const { native } = setup();
  const sink = await createNativePcmAudioSink({ sampleRate: 16000 });
  expect(native.startDuplexAudio).toHaveBeenCalledWith({
    id: 'duplex-1',
    mode: 'playback',
    playbackSampleRate: 16000,
  });
  expect(native.addListener).not.toHaveBeenCalled();
  await sink.write({ ...chunk(1, 2, 3, 4), sampleRate: 16000 });
  expect(native.writePlaybackPcm).toHaveBeenCalledWith('duplex-1', 0, 'AQIDBA==');
  await expect(sink.write({ ...chunk(1, 2), sampleRate: 24000 })).rejects.toThrow('16000 Hz');
  sink.setGain?.(0.3);
  sink.setGain?.(-0.5);
  sink.setGain?.(2);
  expect(native.setPlaybackGain.mock.calls).toEqual([
    ['duplex-1', 0.3],
    ['duplex-1', 0],
    ['duplex-1', 1],
  ]);
  const stop = sink.dispose();
  expect(sink.dispose()).toBe(stop);
  await stop;
  await sink.write(chunk(3, 4));
  expect(native.writePlaybackPcm).toHaveBeenCalledTimes(1);
  expect(native.stopDuplexAudio).toHaveBeenCalledTimes(1);
  expect(native.stopDuplexAudio).toHaveBeenCalledWith('duplex-1');
});

it('discards writes superseded by flush and waits for the current native generation', async () => {
  const { native } = setup();
  const sink = await createNativePcmAudioSink();
  let acknowledgeWrite!: () => void;
  native.writePlaybackPcm.mockImplementationOnce(
    () => new Promise<void>((resolve) => (acknowledgeWrite = resolve)),
  );
  const inFlight = sink.write(chunk(1, 2));
  let acknowledgeFlush!: (generation: number) => void;
  native.flushPlayback
    .mockImplementationOnce(() => new Promise<number>((resolve) => (acknowledgeFlush = resolve)))
    .mockResolvedValueOnce(12);
  const firstFlush = sink.flush();
  const staleWrite = sink.write(chunk(3, 4));
  const secondFlush = sink.flush();
  const nextWrite = sink.write(chunk(5, 6));
  expect(sink.getPlayedDurationMs?.()).toBe(0);
  expect(native.writePlaybackPcm).toHaveBeenCalledTimes(1);
  expect(native.flushPlayback).toHaveBeenCalledTimes(1);

  acknowledgeFlush(11);
  await Promise.all([firstFlush, staleWrite, secondFlush, nextWrite]);
  acknowledgeWrite();
  await inFlight;
  expect(native.writePlaybackPcm.mock.calls).toEqual([
    ['duplex-1', 0, 'AQI='],
    ['duplex-1', 12, 'BQY='],
  ]);
  expect(native.flushPlayback.mock.calls).toEqual([['duplex-1'], ['duplex-1']]);
  await sink.dispose();
});

it('reassembles split PCM samples and drops an incomplete sample on flush', async () => {
  const { native } = setup();
  const sink = await createNativePcmAudioSink();
  await sink.write(chunk(1));
  expect(native.writePlaybackPcm).not.toHaveBeenCalled();
  await sink.write(chunk(2, 3, 4, 5));
  expect(native.writePlaybackPcm).toHaveBeenLastCalledWith('duplex-1', 0, 'AQIDBA==');
  await sink.flush();
  await sink.write(chunk(6, 7));
  expect(native.writePlaybackPcm).toHaveBeenLastCalledWith('duplex-1', 1, 'Bgc=');
  await sink.dispose();
});

it('uses the native played-frame clock, drains, and starts a fresh utterance clock', async () => {
  const { native } = setup();
  jest.useFakeTimers();
  try {
    const sink = await createNativePcmAudioSink();
    await sink.write({ encoding: 'pcm16', data: new Uint8Array(4800) });
    native.getPlaybackProgress.mockReturnValue({ playedFrames: 600, pendingFrames: 1800 });
    expect(sink.getPlayedDurationMs?.()).toBe(25);
    const drained = jest.fn();
    const done = Promise.resolve(sink.finish?.()).then(drained);
    await jest.advanceTimersByTimeAsync(20);
    expect(drained).not.toHaveBeenCalled();

    native.getPlaybackProgress.mockReturnValue({ playedFrames: 2400, pendingFrames: 0 });
    await jest.advanceTimersByTimeAsync(20);
    await done;
    expect(sink.getPlayedDurationMs?.()).toBe(100);
    await sink.write({ encoding: 'pcm16', data: new Uint8Array(4800) });
    expect(sink.getPlayedDurationMs?.()).toBe(0);
    native.getPlaybackProgress.mockReturnValue({ playedFrames: 3600, pendingFrames: 1200 });
    expect(sink.getPlayedDurationMs?.()).toBe(50);
    await sink.dispose();
    expect(sink.getPlayedDurationMs?.()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

it('delivers capture and lifecycle events for the current session and stops idempotently', async () => {
  const { native, subscriptions, emit } = setup();
  const session = await createNativeDuplexAudioSession({ route: 'earpiece' });
  expect(native.startDuplexAudio).toHaveBeenCalledWith({
    id: 'duplex-1',
    mode: 'duplex',
    playbackSampleRate: 24000,
    route: 'earpiece',
  });
  const pcm = jest.fn();
  const level = jest.fn();
  const lifecycle = jest.fn();
  const unsubscribe = session.onPcm(pcm);
  session.onLevel(level);
  session.onEvent(lifecycle);
  emit('duplexPcm', { id: 'other', pcmBase64: 'AAA=', level: 0 });
  emit('duplexPcm', { id: 'duplex-1', pcmBase64: 'AQI=', level: 0.4 });
  expect(pcm.mock.calls).toEqual([['AQI=']]);
  expect(level.mock.calls).toEqual([[0.4]]);
  unsubscribe();
  emit('duplexPcm', { id: 'duplex-1', pcmBase64: 'AwQ=', level: 0.8 });
  expect(pcm).toHaveBeenCalledTimes(1);
  expect(level).toHaveBeenLastCalledWith(0.8);

  const event = { id: 'duplex-1', type: 'route-changed', route: 'bluetooth' } as const;
  emit('duplexEvent', { ...event, id: 'other' });
  emit('duplexEvent', event);
  expect(lifecycle.mock.calls).toEqual([[event]]);
  await session.setMuted(true);
  await session.setRoute('speaker');
  expect(native.setCaptureMuted).toHaveBeenCalledWith('duplex-1', true);
  expect(native.setAudioRoute).toHaveBeenCalledWith('duplex-1', 'speaker');

  const stop = session.stop();
  expect(session.stop()).toBe(stop);
  expect(subscriptions.duplexPcm).toHaveBeenCalledTimes(1);
  expect(subscriptions.duplexEvent).toHaveBeenCalledTimes(1);
  emit('duplexEvent', { id: 'duplex-1', type: 'interrupted' });
  expect(lifecycle).toHaveBeenCalledTimes(1);
  await stop;
  expect(native.stopDuplexAudio).toHaveBeenCalledTimes(1);
  expect(native.stopDuplexAudio).toHaveBeenCalledWith('duplex-1');
});

it('cleans up an active session on abort and joins the same native stop', async () => {
  const { native, subscriptions } = setup();
  const controller = new AbortController();
  const session = await createNativeDuplexAudioSession({ signal: controller.signal });
  controller.abort();
  await session.stop();
  expect(subscriptions.duplexPcm).toHaveBeenCalledTimes(1);
  expect(subscriptions.duplexEvent).toHaveBeenCalledTimes(1);
  expect(native.stopDuplexAudio).toHaveBeenCalledTimes(1);
});

it('stops a native engine whose startup completes after it is aborted', async () => {
  const { native } = setup();
  let acknowledgeStart!: () => void;
  native.startDuplexAudio.mockImplementationOnce(
    () => new Promise<void>((resolve) => (acknowledgeStart = resolve)),
  );
  const controller = new AbortController();
  const started = createNativeDuplexAudioSession({ signal: controller.signal });
  const reason = new Error('cancelled');
  controller.abort(reason);
  expect(native.stopDuplexAudio).not.toHaveBeenCalled();
  acknowledgeStart();
  await expect(started).rejects.toBe(reason);
  expect(native.stopDuplexAudio).toHaveBeenCalledWith('duplex-1');
  expect(native.addListener).not.toHaveBeenCalled();
});
