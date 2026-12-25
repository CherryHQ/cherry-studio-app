import { randomUUID as mockRandomUUID } from 'node:crypto';

import { AppState, type AppStateStatus, Platform } from 'react-native';

import { projectDiagnosticLog } from '@/backend/services/diagnostics/diagnosticMetadata';
import { installAppFailureReporter } from '@/shared/core/logger/appFailureReporting';
import { installLogWriter, LoggerService } from '@/shared/core/logger/LoggerService';

import type { KeepAliveTask } from '..';
import { IosBackgroundExecutionSource } from '../IosBackgroundExecutionSource';
import { KeepAliveInterruptionError } from '../KeepAliveInterruptionError';

const mockBegin = jest.fn<Promise<boolean>, [string]>();
const mockEnd = jest.fn<Promise<void>, [string]>();
const mockBeginAudio = jest.fn<Promise<boolean>, [string]>();
const mockEndAudio = jest.fn<Promise<void>, [string]>();
const mockBeginContinued = jest.fn<Promise<boolean>, [string, KeepAliveTask]>();
const mockUpdateContinued = jest.fn<Promise<void>, [string, KeepAliveTask]>();
const mockEndContinued = jest.fn<Promise<void>, [string, boolean]>();
const mockRemove = jest.fn();
let mockExpire: (event: { id: string }) => void;
let mockAudioState: (event: { id: string; active: boolean }) => void;
let mockContinuedState: (event: {
  id: string;
  state: 'active' | 'unavailable' | 'expired';
}) => void;
let consent: boolean | null;
let changeConsent: () => void;
let continuedProcessingEnabled: boolean;
let changeContinuedProcessing: () => void;
const unsubscribeContinuedProcessing = jest.fn();
const preference = { readCached: jest.fn(), subscribeChange: jest.fn() };

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

jest.mock('../../../../../modules/system-integration', () => ({
  getSystemIntegration: () => ({
    beginBackgroundExecution: mockBegin,
    endBackgroundExecution: mockEnd,
    beginBackgroundAudioExecution: mockBeginAudio,
    endBackgroundAudioExecution: mockEndAudio,
    beginContinuedProcessingTask: mockBeginContinued,
    updateContinuedProcessingTask: mockUpdateContinued,
    endContinuedProcessingTask: mockEndContinued,
    addListener: (
      event: string,
      listener: typeof mockExpire | typeof mockAudioState | typeof mockContinuedState,
    ) => {
      if (event === 'onBackgroundExecutionExpired') mockExpire = listener as typeof mockExpire;
      else if (event === 'onBackgroundAudioStateChanged')
        mockAudioState = listener as typeof mockAudioState;
      else mockContinuedState = listener as typeof mockContinuedState;
      return { remove: mockRemove };
    },
  }),
}));

describe('IosBackgroundExecutionSource', () => {
  let appStateListener: (state: AppStateStatus) => void;
  const changeState = (state: AppStateStatus) => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: state });
    appStateListener(state);
  };

  beforeEach(() => {
    Object.defineProperty(Platform, 'Version', { configurable: true, value: '26.0' });
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockBegin.mockResolvedValue(true);
    mockEnd.mockResolvedValue(undefined);
    mockBeginAudio.mockResolvedValue(true);
    mockEndAudio.mockResolvedValue(undefined);
    mockBeginContinued.mockResolvedValue(false);
    mockUpdateContinued.mockResolvedValue(undefined);
    mockEndContinued.mockResolvedValue(undefined);
    consent = null;
    continuedProcessingEnabled = true;
    preference.readCached.mockImplementation((key: string) =>
      key === 'app.ios_continued_processing.enabled' ? continuedProcessingEnabled : consent,
    );
    preference.subscribeChange.mockImplementation((key: string) => (listener: () => void) => {
      if (key === 'app.background_audio.consent') {
        changeConsent = listener;
        return jest.fn();
      }
      changeContinuedProcessing = listener;
      return unsubscribeContinuedProcessing;
    });
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('shares a finite window and stops immediately after the last release', async () => {
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const first = source.acquire('chat');
    const second = source.acquire('painting');
    await flushOperations();
    expect(source.getStatus()).toBe('limited');
    expect(mockBegin).toHaveBeenCalledTimes(1);
    const id = mockBegin.mock.calls[0][0];
    first.release();
    first.release();
    await flushOperations();
    expect(mockEnd).not.toHaveBeenCalled();
    second.release();
    await flushOperations();
    expect(mockEnd).toHaveBeenCalledWith(id);
    expect(source.getStatus()).toBe('idle');
    await source._doStop();
    expect(mockRemove).toHaveBeenCalledTimes(3);
  });

  test('expiration interrupts each held consumer once and cannot renew while backgrounded', async () => {
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupted = jest.fn();
    const released = jest.fn();
    const first = source.acquire('chat', interrupted);
    source.acquire('painting', interrupted);
    source.acquire('finished', released).release();
    await flushOperations();
    changeState('background');
    const id = mockBegin.mock.calls[0][0];
    mockExpire({ id });
    mockExpire({ id });
    await flushOperations();
    expect(interrupted).toHaveBeenCalledTimes(2);
    expect(released).not.toHaveBeenCalled();
    expect(source.getStatus()).toBe('interrupted');
    const late = jest.fn();
    source.acquire('late', late);
    await flushOperations();
    expect(late).toHaveBeenCalledTimes(1);
    expect(mockBegin).toHaveBeenCalledTimes(1);
    first.release();
    changeState('active');
    source.acquire('new work');
    await flushOperations();
    expect(mockBegin).toHaveBeenCalledTimes(2);
    mockExpire({ id });
    expect(source.getStatus()).toBe('limited');
    expect(interrupted).toHaveBeenCalledTimes(2);
    await source._doStop();
  });

  test('denied foreground admission leaves foreground work usable but interrupts on background entry', async () => {
    mockBegin.mockResolvedValue(false);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupted = jest.fn();
    source.acquire('chat', interrupted);
    await flushOperations();
    expect(interrupted).not.toHaveBeenCalled();
    expect(source.getStatus()).toBe('limited');
    changeState('background');
    await flushOperations();
    expect(interrupted).toHaveBeenCalledTimes(1);
    expect(mockBegin).toHaveBeenCalledTimes(1);
    await source._doStop();
  });

  test('disposal waits for pending admission then ends its assertion', async () => {
    let admit!: (value: boolean) => void;
    mockBegin.mockImplementation(
      () =>
        new Promise((resolve) => {
          admit = resolve;
        }),
    );
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupted = jest.fn();
    source.acquire('chat', interrupted);
    await flushOperations();
    const stopped = source._doStop();
    admit(true);
    await stopped;
    expect(mockEnd).toHaveBeenCalledWith(mockBegin.mock.calls[0][0]);
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    source.acquire('late', interrupted).release();
    await flushOperations();
    expect(interrupted).not.toHaveBeenCalled();
    expect(mockBegin).toHaveBeenCalledTimes(1);
  });

  test.each([null, false])(
    'does not start audio without an explicit true decision (%s)',
    async (decision) => {
      consent = decision;
      const source = new IosBackgroundExecutionSource(preference);
      await source._doInit();
      source.acquire('chat');
      await flushOperations();
      expect(mockBeginAudio).not.toHaveBeenCalled();
      expect(mockBegin).toHaveBeenCalledTimes(1);
      await source._doStop();
    },
  );

  test('consent upgrades unfinished work and audio survives finite expiry until it is interrupted', async () => {
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupt = jest.fn();
    source.acquire('chat', interrupt);
    await flushOperations();
    consent = true;
    changeConsent();
    await flushOperations();
    expect(mockBeginAudio).toHaveBeenCalledTimes(1);
    const audioId = mockBeginAudio.mock.calls[0][0];
    changeState('background');
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    await flushOperations();
    expect(interrupt).not.toHaveBeenCalled();
    expect(source.getStatus()).toBe('limited');
    source.acquire('second', interrupt);
    await flushOperations();
    expect(mockBeginAudio).toHaveBeenCalledTimes(1);
    mockAudioState({ id: audioId, active: false });
    await flushOperations();
    expect(interrupt).toHaveBeenCalledTimes(2);
    expect(source.getStatus()).toBe('interrupted');
    expect(mockEndAudio).toHaveBeenCalledWith(audioId);
    mockAudioState({ id: audioId, active: true });
    expect(source.getStatus()).toBe('interrupted');
    expect(mockBegin).toHaveBeenCalledTimes(1);
    await source._doStop();
  });

  test('the last release immediately stops shared audio and finite protection', async () => {
    consent = true;
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const first = source.acquire('chat');
    const second = source.acquire('painting');
    await flushOperations();
    first.release();
    first.release();
    await flushOperations();
    expect(mockEndAudio).not.toHaveBeenCalled();
    second.release();
    await flushOperations();
    expect(mockEndAudio).toHaveBeenCalledTimes(1);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    expect(source.getStatus()).toBe('idle');
    await source._doStop();
  });

  test('a newer audio-loss event wins over a pending admission response and falls back to UIKit', async () => {
    consent = true;
    mockBeginAudio.mockImplementation(async (id) => {
      mockAudioState({ id, active: false });
      return true;
    });
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupt = jest.fn();
    source.acquire('chat', interrupt);
    await flushOperations();
    changeState('background');
    expect(interrupt).not.toHaveBeenCalled();
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    await flushOperations();
    expect(interrupt).toHaveBeenCalledTimes(1);
    await source._doStop();
  });

  test('revoking consent ends audio while retaining the remaining finite window', async () => {
    consent = true;
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupt = jest.fn();
    source.acquire('chat', interrupt);
    await flushOperations();
    changeState('background');
    consent = false;
    changeConsent();
    await flushOperations();
    expect(mockEndAudio).toHaveBeenCalledTimes(1);
    expect(mockEnd).not.toHaveBeenCalled();
    expect(interrupt).not.toHaveBeenCalled();
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    await flushOperations();
    expect(interrupt).toHaveBeenCalledTimes(1);
    await source._doStop();
  });

  test('background entry retries failed foreground audio admission before the finite window expires', async () => {
    consent = true;
    mockBeginAudio.mockResolvedValueOnce(false);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupt = jest.fn();
    source.acquire('chat', interrupt);
    await flushOperations();
    expect(mockBeginAudio).toHaveBeenCalledTimes(1);
    changeState('background');
    await flushOperations();
    expect(mockBeginAudio).toHaveBeenCalledTimes(2);
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    await flushOperations();
    expect(interrupt).not.toHaveBeenCalled();
    await source._doStop();
  });

  const task: KeepAliveTask = {
    title: 'Conversation',
    subtitle: 'Preparing',
    completedUnitCount: 0,
    totalUnitCount: 3,
  };

  test('a saved disabled preference uses the finite window and only new work can opt in', async () => {
    continuedProcessingEnabled = false;
    mockBeginContinued.mockResolvedValue(true);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const deepLinkUrl = 'cherry:///?sessionId=a';
    source.acquire('chat', undefined, { ...task, deepLinkUrl });
    await flushOperations();
    expect(mockBeginContinued).not.toHaveBeenCalled();
    expect(source.systemActivities.has(deepLinkUrl)).toBe(false);
    expect(mockBegin).toHaveBeenCalledTimes(1);

    continuedProcessingEnabled = true;
    changeContinuedProcessing();
    await flushOperations();
    expect(mockBeginContinued).not.toHaveBeenCalled();
    source.acquire('new chat', undefined, task);
    await flushOperations();
    expect(mockBeginContinued).toHaveBeenCalledTimes(1);
    await source._doStop();
    expect(unsubscribeContinuedProcessing).toHaveBeenCalledTimes(1);
  });

  test('disabling continued processing ends an active system task while its lease is held', async () => {
    consent = true;
    mockBeginContinued.mockResolvedValue(true);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const deepLinkUrl = 'cherry:///?sessionId=a';
    const interrupt = jest.fn();
    const lease = source.acquire('chat', interrupt, { ...task, deepLinkUrl });
    await flushOperations();
    const [id] = mockBeginContinued.mock.calls[0];
    mockContinuedState({ id, state: 'active' });
    expect(source.systemActivities.hasActive()).toBe(true);

    continuedProcessingEnabled = false;
    changeContinuedProcessing();
    mockContinuedState({ id, state: 'expired' });
    await flushOperations();
    expect(mockEndContinued).toHaveBeenCalledWith(id, false);
    expect(source.systemActivities.hasActive()).toBe(false);
    expect(source.systemActivities.has(deepLinkUrl)).toBe(false);
    expect(mockEnd).not.toHaveBeenCalled();
    expect(mockBeginAudio).toHaveBeenCalledTimes(1);
    expect(interrupt).not.toHaveBeenCalled();

    lease.release('completed');
    await source._doStop();
    expect(mockEndContinued).toHaveBeenCalledTimes(1);
  });

  test('older iOS leaves presentation available immediately', async () => {
    Object.defineProperty(Platform, 'Version', { configurable: true, value: '18.4' });
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const deepLinkUrl = 'cherry:///?sessionId=a';
    source.acquire('chat', undefined, { ...task, deepLinkUrl });
    expect(source.systemActivities.has(deepLinkUrl)).toBe(false);
    await flushOperations();
    expect(mockBeginContinued).not.toHaveBeenCalled();
    expect(mockBegin).toHaveBeenCalledTimes(1);
    await source._doStop();
  });

  test('reserves only the requesting destination through admission and cancellation', async () => {
    mockBeginContinued.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const chat = 'cherry:///?sessionId=a';
    const painting = 'cherry://paintings?paintingId=b';
    const changes: [string, boolean][] = [];
    const subscription = source.systemActivities.onChange((url) => {
      if (url) changes.push([url, source.systemActivities.has(url)]);
    });
    const lease = source.acquire('chat', undefined, { ...task, deepLinkUrl: chat });
    source.acquire('painting', undefined, { ...task, deepLinkUrl: painting });
    expect(changes).toEqual([
      [chat, true],
      [painting, true],
    ]);
    await flushOperations();
    expect(changes.at(-1)).toEqual([painting, false]);
    const [id, progress] = mockBeginContinued.mock.calls[0]!;
    expect(progress).toEqual(task);
    expect(source.systemActivities.hasActive()).toBe(false);
    mockContinuedState({ id, state: 'active' });
    expect(source.systemActivities.hasActive()).toBe(true);
    mockContinuedState({ id, state: 'expired' });
    expect(source.systemActivities.has(chat)).toBe(true);
    lease.release();
    await flushOperations();
    expect(changes.at(-1)).toEqual([chat, false]);
    expect(source.systemActivities.hasActive()).toBe(false);
    mockContinuedState({ id, state: 'active' });
    expect(source.systemActivities.has(chat)).toBe(false);
    subscription.dispose();
    await source._doStop();
  });

  test('prefers native continued processing and never starts silence while it is pending or active', async () => {
    consent = true;
    mockBeginContinued.mockResolvedValue(true);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupt = jest.fn();
    const lease = source.acquire('chat', interrupt, task);
    await flushOperations();
    const id = mockBeginContinued.mock.calls[0][0];
    expect(mockBeginAudio).not.toHaveBeenCalled();
    mockContinuedState({ id, state: 'active' });
    changeState('background');
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    await flushOperations();
    expect(interrupt).not.toHaveBeenCalled();
    const progress = { ...task, subtitle: 'Responding', completedUnitCount: 2 };
    lease.update?.(progress);
    await flushOperations();
    expect(mockUpdateContinued).toHaveBeenLastCalledWith(id, progress);
    expect(mockBeginAudio).not.toHaveBeenCalled();
    lease.release('completed');
    await flushOperations();
    expect(mockEndContinued).toHaveBeenCalledWith(id, true);
    mockContinuedState({ id, state: 'expired' });
    expect(interrupt).not.toHaveBeenCalled();
    expect(mockBeginAudio).not.toHaveBeenCalled();
    expect(source.getStatus()).toBe('idle');
    await source._doStop();
  });

  test.each(['denied', 'unavailable'] as const)(
    'uses consented audio only after continued processing is %s, without automatic resubmission',
    async (failure) => {
      consent = true;
      mockBeginContinued.mockResolvedValue(failure !== 'denied');
      const source = new IosBackgroundExecutionSource(preference);
      await source._doInit();
      const deepLinkUrl = 'cherry:///?sessionId=a';
      source.acquire('chat', jest.fn(), { ...task, deepLinkUrl });
      await flushOperations();
      const id = mockBeginContinued.mock.calls[0][0];
      if (failure === 'unavailable') {
        expect(source.systemActivities.has(deepLinkUrl)).toBe(true);
        expect(mockBeginAudio).not.toHaveBeenCalled();
        mockContinuedState({ id, state: 'unavailable' });
        await flushOperations();
      }
      expect(mockBeginAudio).toHaveBeenCalledTimes(1);
      expect(source.systemActivities.has(deepLinkUrl)).toBe(false);
      mockContinuedState({ id, state: 'active' });
      expect(source.systemActivities.has(deepLinkUrl)).toBe(false);
      changeState('background');
      changeState('active');
      await flushOperations();
      expect(mockBeginContinued).toHaveBeenCalledTimes(1);
      await source._doStop();
    },
  );

  test('native revocation logs only safe metadata, interrupts once and never falls back for that task', async () => {
    consent = true;
    mockBeginContinued.mockResolvedValue(true);
    const info = jest.spyOn(LoggerService.prototype, 'info').mockImplementation(() => {});
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupt = jest.fn();
    const lease = source.acquire('chat', interrupt, task);
    await flushOperations();
    const id = mockBeginContinued.mock.calls[0][0];
    mockContinuedState({ id, state: 'active' });
    mockContinuedState({ id, state: 'expired' });
    mockContinuedState({ id, state: 'expired' });
    await flushOperations();
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(interrupt.mock.calls[0][0]).toBeInstanceOf(KeepAliveInterruptionError);
    expect(interrupt.mock.calls[0][0].reason).toBe('continued-processing-expired');
    expect(
      info.mock.calls.filter(([message]) => message === 'Continued processing expired'),
    ).toEqual([
      [
        'Continued processing expired',
        {
          operation: 'background.continued_processing',
          reasonCode: 'continued-processing-expired',
          appState: 'active',
        },
      ],
    ]);
    mockContinuedState({ id, state: 'active' });
    changeState('background');
    changeState('active');
    lease.update?.({ ...task, completedUnitCount: 1 });
    await flushOperations();
    expect(mockBeginContinued).toHaveBeenCalledTimes(1);
    expect(mockBeginAudio).not.toHaveBeenCalled();
    lease.release();
    await flushOperations();
    expect(mockEndContinued).toHaveBeenCalledWith(id, false);
    await source._doStop();
  });

  test('does not let generic demand start audio before a revoked task finishes cancelling', async () => {
    consent = true;
    mockBeginContinued.mockResolvedValue(true);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const taskLease = source.acquire('chat', jest.fn(), task);
    source.acquire('other');
    await flushOperations();
    const id = mockBeginContinued.mock.calls[0][0];
    mockContinuedState({ id, state: 'active' });
    mockContinuedState({ id, state: 'expired' });
    await flushOperations();
    expect(mockBeginAudio).not.toHaveBeenCalled();
    taskLease.release();
    await flushOperations();
    expect(mockBeginAudio).toHaveBeenCalledTimes(1);
    await source._doStop();
  });

  test('expiry releases its fence after suspension and permits audio and a fresh foreground task', async () => {
    consent = true;
    mockBeginContinued.mockResolvedValue(true);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    let finishSuspension!: () => void;
    const suspension = new Promise<void>((resolve) => {
      finishSuspension = resolve;
    });
    const interrupt = jest.fn(async () => {
      await suspension;
      lease.release();
    });
    const other = jest.fn();
    const deepLinkUrl = 'cherry:///?sessionId=a';
    const lease = source.acquire('chat', interrupt, { ...task, deepLinkUrl });
    source.acquire('other', other);
    await flushOperations();
    const id = mockBeginContinued.mock.calls[0][0];
    mockContinuedState({ id, state: 'active' });
    changeState('background');
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    mockContinuedState({ id, state: 'expired' });
    await flushOperations();
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(mockBeginAudio).not.toHaveBeenCalled();
    expect(source.systemActivities.hasActive()).toBe(true);
    finishSuspension();
    await flushOperations();
    expect(mockEndContinued).toHaveBeenCalledWith(id, false);
    expect(source.systemActivities.has(deepLinkUrl)).toBe(false);
    expect(source.systemActivities.hasActive()).toBe(false);
    expect(mockBeginAudio).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();

    changeState('active');
    const recovered = jest.fn();
    const replacement = source.acquire('chat', recovered, { ...task, deepLinkUrl });
    await flushOperations();
    const replacementId = mockBeginContinued.mock.calls[1][0];
    expect(replacementId).not.toBe(id);
    mockContinuedState({ id: replacementId, state: 'active' });
    mockContinuedState({ id, state: 'expired' });
    changeState('background');
    await flushOperations();
    expect(recovered).not.toHaveBeenCalled();
    expect(mockEndAudio).toHaveBeenCalled();
    expect(source.systemActivities.has(deepLinkUrl)).toBe(true);
    replacement.release();
    await source._doStop();
  });

  test('revoking one task leaves another admitted task protected', async () => {
    consent = true;
    mockBeginContinued.mockResolvedValue(true);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const first = jest.fn();
    const second = jest.fn();
    source.acquire('first', first, task);
    source.acquire('second', second, task);
    await flushOperations();
    const firstId = mockBeginContinued.mock.calls[0][0];
    const secondId = mockBeginContinued.mock.calls[1][0];
    mockContinuedState({ id: firstId, state: 'active' });
    mockContinuedState({ id: secondId, state: 'active' });
    changeState('background');
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    mockContinuedState({ id: firstId, state: 'expired' });
    await flushOperations();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    expect(mockBeginAudio).not.toHaveBeenCalled();
    await source._doStop();
  });

  test('unfinished work retains protection without progress or screen interaction', async () => {
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupt = jest.fn();
    source.acquire('long request', interrupt);
    await flushOperations();
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(mockEnd).not.toHaveBeenCalled();
    expect(interrupt).not.toHaveBeenCalled();
    expect(source.getStatus()).toBe('limited');
    await source._doStop();
  });

  test('continued processing stays protected until completion without an inactivity deadline', async () => {
    consent = true;
    mockBeginContinued.mockResolvedValue(true);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const interrupt = jest.fn();
    const lease = source.acquire('chat', interrupt, task);
    await flushOperations();
    const id = mockBeginContinued.mock.calls[0][0];
    mockContinuedState({ id, state: 'active' });
    changeState('background');
    mockExpire({ id: mockBegin.mock.calls[0][0] });
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(source.getStatus()).toBe('limited');
    expect(interrupt).not.toHaveBeenCalled();
    expect(mockEndContinued).not.toHaveBeenCalled();
    expect(mockBeginAudio).not.toHaveBeenCalled();
    lease.release('completed');
    await flushOperations();
    expect(mockEndContinued).toHaveBeenCalledWith(id, true);
    expect(mockBeginContinued).toHaveBeenCalledTimes(1);
    expect(mockBeginAudio).not.toHaveBeenCalled();
    expect(source.getStatus()).toBe('idle');
    await source._doStop();
  });

  test('a waiting consumer retains shared protection after another task completes', async () => {
    consent = true;
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const waiting = source.acquire('waiting');
    const active = source.acquire('painting');
    await flushOperations();
    active.release('completed');
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(mockEnd).not.toHaveBeenCalled();
    expect(mockEndAudio).not.toHaveBeenCalled();
    expect(source.getStatus()).toBe('limited');
    waiting.release();
    await flushOperations();
    expect(mockEnd).toHaveBeenCalledTimes(1);
    expect(mockEndAudio).toHaveBeenCalledTimes(1);
    expect(source.getStatus()).toBe('idle');
    await source._doStop();
  });

  test('foreground return cannot revive protection after the last consumer releases', async () => {
    consent = true;
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const lease = source.acquire('chat');
    await flushOperations();
    lease.release('completed');
    await flushOperations();
    changeState('background');
    await jest.advanceTimersByTimeAsync(60_000);
    changeState('active');
    await flushOperations();
    expect(source.getStatus()).toBe('idle');
    expect(mockBeginAudio).toHaveBeenCalledTimes(1);
    expect(mockEndAudio).toHaveBeenCalledTimes(1);
    expect(mockBegin).toHaveBeenCalledTimes(1);
    await source._doStop();
  });

  test('does not turn background demand or foreground return into a user task request', async () => {
    mockBeginContinued.mockResolvedValue(true);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    changeState('background');
    source.acquire('restored', jest.fn(), task);
    await flushOperations();
    changeState('active');
    await flushOperations();
    expect(mockBeginContinued).not.toHaveBeenCalled();
    await source._doStop();
  });

  test('logs closed metadata for continued processing lifecycle without expanding Sentry reporting', async () => {
    const reporter = jest.fn();
    const writer = jest.fn(projectDiagnosticLog);
    const removeReporter = installAppFailureReporter(reporter);
    const removeWriter = installLogWriter(writer);
    try {
      // 1. Activation and completion request on an active task.
      mockBeginContinued.mockResolvedValue(true);
      const source = new IosBackgroundExecutionSource(preference);
      await source._doInit();
      const observedOrder: string[] = [];
      source.systemActivities.onChange(() => observedOrder.push('change'));
      writer.mockImplementation((record) => {
        if (
          record.message === 'Continued processing state changed' ||
          record.message === 'Continued processing expired'
        )
          observedOrder.push('log');
        return projectDiagnosticLog(record);
      });
      const lease = source.acquire('chat', jest.fn(), task);
      await flushOperations();
      const id = mockBeginContinued.mock.calls[0]![0];
      observedOrder.length = 0;
      mockContinuedState({ id, state: 'active' });
      await flushOperations();
      expect(observedOrder).toEqual(['log', 'change']);
      lease.release('completed');
      await flushOperations();
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          level: 'info',
          module: 'IosBackgroundExecution',
          message: 'Continued processing state changed',
          facts: { operation: 'background.continued_processing', outcome: 'active' },
        }),
      );
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          level: 'info',
          module: 'IosBackgroundExecution',
          message: 'Continued processing retired',
          facts: {
            operation: 'background.continued_processing',
            outcome: 'completion_requested',
            reasonCode: 'active',
          },
        }),
      );

      // 2. Rejected submission + completed lease reports unavailable state (not completed).
      writer.mockClear();
      mockBeginContinued.mockResolvedValueOnce(false);
      const rejectedLease = source.acquire('chat', jest.fn(), task);
      await flushOperations();
      rejectedLease.release('completed');
      await flushOperations();
      const rejectWarnings = writer.mock.results
        .map((r) => r.value)
        .filter((v) => v?.message === 'Continued processing unavailable; using fallback');
      expect(rejectWarnings).toHaveLength(1);
      expect(rejectWarnings[0]?.facts).toEqual({
        operation: 'background.continued_processing',
        reasonCode: 'submission-rejected',
      });
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          message: 'Continued processing retired',
          facts: {
            operation: 'background.continued_processing',
            outcome: 'completion_requested',
            reasonCode: 'unavailable',
          },
        }),
      );

      // 3. Submission error emits only one warning (not submission-rejected).
      writer.mockClear();
      mockBeginContinued.mockRejectedValueOnce(new Error('private submit error'));
      const errorLease = source.acquire('chat', jest.fn(), task);
      await flushOperations();
      const errorWarnings = writer.mock.results
        .map((r) => r.value)
        .filter((v) => v?.message === 'Continued processing unavailable; using fallback');
      expect(errorWarnings).toHaveLength(1);
      expect(errorWarnings[0]?.facts).toEqual({
        operation: 'background.continued_processing',
        reasonCode: 'submission-error',
      });
      expect(JSON.stringify(errorWarnings)).not.toMatch(/private submit error/);

      // 4. Cleanup failure logs locally with zero Sentry reporting.
      writer.mockClear();
      const cleanupError = Object.assign(new Error('private cleanup error'), { code: 'E_CLEAN' });
      mockEndContinued.mockRejectedValueOnce(cleanupError);
      errorLease.release();
      await flushOperations();
      expect(reporter).not.toHaveBeenCalled();
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          level: 'error',
          module: 'IosBackgroundExecution',
          message: 'Continued processing cleanup failed',
          facts: {
            operation: 'background.continued_processing',
            'error.type': 'Error',
            'error.code': 'E_CLEAN',
          },
        }),
      );
      expect(JSON.stringify(writer.mock.results)).not.toMatch(/private cleanup error/);

      // 5. System expiry logs before synchronous activityChanges notification.
      writer.mockClear();
      mockBeginContinued.mockResolvedValueOnce(true);
      const expiringLease = source.acquire('chat', jest.fn(), task);
      await flushOperations();
      const expiringId = mockBeginContinued.mock.calls.at(-1)![0];
      observedOrder.length = 0;
      mockContinuedState({ id: expiringId, state: 'expired' });
      await flushOperations();
      expect(observedOrder).toEqual(['log', 'change']);
      expiringLease.release();
      await flushOperations();

      // 6. App-initiated interruption while still starting logs the first native end request before release.
      writer.mockClear();
      mockBegin.mockResolvedValueOnce(false);
      mockBeginContinued.mockResolvedValueOnce(true);
      const interruptedLease = source.acquire('chat', jest.fn(), task);
      await flushOperations();
      changeState('background');
      await flushOperations();
      expect(writer).toHaveReturnedWith(
        expect.objectContaining({
          level: 'info',
          module: 'IosBackgroundExecution',
          message: 'Continued processing retired',
          facts: {
            operation: 'background.continued_processing',
            outcome: 'interrupted_end_requested',
            reasonCode: 'starting',
          },
        }),
      );
      interruptedLease.release();
      changeState('active');
      await flushOperations();
      await source._doStop();
    } finally {
      removeWriter();
      removeReporter();
    }
  });
});

async function flushOperations(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}
