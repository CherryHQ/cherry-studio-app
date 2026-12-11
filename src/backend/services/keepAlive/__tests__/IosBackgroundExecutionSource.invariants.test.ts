import { randomUUID as mockRandomUUID } from 'node:crypto';

import * as fc from 'fast-check';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { fastCheckParams } from '@/shared/utils/__tests__/_fastCheck';

import { IosBackgroundExecutionSource } from '../IosBackgroundExecutionSource';
import type { KeepAliveLease, KeepAliveTask } from '../KeepAliveCoordinator';

const action = fc.oneof(
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('acquire') }) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('release'), index: fc.nat(29), twice: fc.boolean() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('appState'),
      state: fc.constantFrom<AppStateStatus>('active', 'background', 'inactive'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('consent'), enabled: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('expire') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('audio'), active: fc.boolean() }) },
);

const activeNativeTasks = new Set<string>();
const activeAudioTasks = new Set<string>();
const mockBegin = jest.fn<Promise<boolean>, [string]>();
const mockEnd = jest.fn<Promise<void>, [string]>();
const mockBeginAudio = jest.fn<Promise<boolean>, [string]>();
const mockEndAudio = jest.fn<Promise<void>, [string]>();
const mockBeginContinued = jest.fn<Promise<boolean>, [string, KeepAliveTask]>();
const mockUpdateContinued = jest.fn<Promise<void>, [string, KeepAliveTask]>();
const mockEndContinued = jest.fn<Promise<void>, [string, boolean]>();
let mockExpire: ((event: { id: string }) => void) | undefined;
let mockAudioState: ((event: { id: string; active: boolean }) => void) | undefined;
let consent: boolean | null = null;
let notifyConsentChange: (() => void) | undefined;
let continuedProcessingEnabled: boolean;
let notifyContinuedProcessingChange: () => void;

const preference = {
  readCached: jest.fn(),
  subscribeChange: jest.fn(),
};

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
      listener: (payload: { id: string; active?: boolean; state?: string }) => void,
    ) => {
      if (event === 'onBackgroundExecutionExpired') mockExpire = listener;
      else if (event === 'onBackgroundAudioStateChanged')
        mockAudioState = listener as typeof mockAudioState;
      return { remove: jest.fn() };
    },
  }),
}));

async function flushMicrotasks() {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
}

describe('IosBackgroundExecutionSource lease state-machine invariants', () => {
  let appStateListener: ((state: AppStateStatus) => void) | undefined;

  const setAppState = (next: AppStateStatus) => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: next });
    appStateListener?.(next);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    activeNativeTasks.clear();
    activeAudioTasks.clear();
    consent = null;
    continuedProcessingEnabled = true;
    Object.defineProperty(Platform, 'Version', { configurable: true, value: '26.0' });

    mockBegin.mockImplementation(async (id) => {
      activeNativeTasks.add(id);
      return true;
    });
    mockEnd.mockImplementation(async (id) => {
      activeNativeTasks.delete(id);
    });
    mockBeginAudio.mockImplementation(async (id) => {
      activeAudioTasks.add(id);
      return true;
    });
    mockEndAudio.mockImplementation(async (id) => {
      activeAudioTasks.delete(id);
    });
    mockBeginContinued.mockResolvedValue(false);
    mockUpdateContinued.mockResolvedValue(undefined);
    mockEndContinued.mockResolvedValue(undefined);

    preference.readCached.mockImplementation((key: string) =>
      key === 'app.ios_continued_processing.enabled' ? continuedProcessingEnabled : consent,
    );
    preference.subscribeChange.mockImplementation((key: string) => (listener: () => void) => {
      if (key === 'app.background_audio.consent') notifyConsentChange = listener;
      else notifyContinuedProcessingChange = listener;
      return jest.fn();
    });
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retires in-flight admission and skips queued requests even if the preference is re-enabled', async () => {
    const admission = Promise.withResolvers<boolean>();
    mockBeginContinued.mockReturnValueOnce(admission.promise);
    const source = new IosBackgroundExecutionSource(preference);
    await source._doInit();
    const task = {
      title: 'Conversation',
      subtitle: 'Preparing',
      completedUnitCount: 0,
      totalUnitCount: 3,
    };
    const first = source.acquire('first', undefined, { ...task, deepLinkUrl: 'cherry://first' });
    await flushMicrotasks();
    const [id] = mockBeginContinued.mock.calls[0];
    const second = source.acquire('second', undefined, { ...task, deepLinkUrl: 'cherry://second' });
    try {
      continuedProcessingEnabled = false;
      notifyContinuedProcessingChange();
      continuedProcessingEnabled = true;
      notifyContinuedProcessingChange();
      await flushMicrotasks();

      expect(mockEndContinued).toHaveBeenCalledWith(id, false);
      expect(source.systemActivities.has('cherry://first')).toBe(false);
      expect(source.systemActivities.has('cherry://second')).toBe(false);
      admission.resolve(true);
    } finally {
      admission.resolve(false);
      first.release();
      second.release();
      await source._doStop();
    }
    expect(source.getStatus()).toBe('idle');
    expect(mockBeginContinued).toHaveBeenCalledTimes(1);
    expect(mockEndContinued).toHaveBeenCalledTimes(1);
  });

  it('preserves K1-K4 across generated acquire/release/appstate/expiry sequences', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(action, { maxLength: 30, size: 'max' }), async (actions) => {
        activeNativeTasks.clear();
        activeAudioTasks.clear();
        consent = null;
        setAppState('active');

        const source = new IosBackgroundExecutionSource(preference);
        await source._doInit();

        const held: { lease: KeepAliveLease; interrupted: number; released: boolean }[] = [];
        let foregroundInterrupts = 0;

        let stopped = false;
        try {
          for (const [step, action] of actions.entries()) {
            if (action.kind === 'acquire') {
              const entry = {
                lease: null as unknown as KeepAliveLease,
                interrupted: 0,
                released: false,
              };
              entry.lease = source.acquire(`task-${step}`, () => {
                entry.interrupted += 1;
                if (AppState.currentState === 'active') {
                  foregroundInterrupts += 1;
                }
              });
              held.push(entry);
            } else if (action.kind === 'release' && held.length > 0) {
              // Release a lease (including occasional deliberate double-release to test K2).
              const idx = action.index % held.length;
              const item = held[idx]!;
              item.lease.release('completed');
              item.released = true;
              if (action.twice) {
                item.lease.release('completed');
              }
            } else if (action.kind === 'appState') {
              setAppState(action.state);
            } else if (action.kind === 'consent') {
              consent = action.enabled;
              notifyConsentChange?.();
            } else if (action.kind === 'expire' && activeNativeTasks.size > 0) {
              const id = [...activeNativeTasks][0]!;
              activeNativeTasks.delete(id);
              mockExpire?.({ id });
            } else if (action.kind === 'audio' && activeAudioTasks.size > 0) {
              const id = [...activeAudioTasks][0]!;
              mockAudioState?.({ id, active: action.active });
            }

            await flushMicrotasks();

            // K3: Expiry queued while app is foreground must never interrupt foreground holders.
            expect(foregroundInterrupts).toBe(0);
          }

          // Release every remaining lease (twice to confirm idempotency).
          for (const item of held) {
            item.lease.release('completed');
            item.lease.release('completed');
            item.released = true;
          }
          await flushMicrotasks();

          // K1: Zero active leases -> status returns to idle and zero leaked native tasks remain.
          expect(source.getStatus()).toBe('idle');
          expect(activeNativeTasks.size).toBe(0);
          expect(activeAudioTasks.size).toBe(0);

          // K4: Stopping ends all activity cleanly and later acquire() is a safe no-op.
          await source._doStop();
          stopped = true;
          await flushMicrotasks();
          const callsBefore = mockBegin.mock.calls.length + mockBeginAudio.mock.calls.length;
          const postDisposeLease = source.acquire('after-dispose');
          postDisposeLease.release();
          await flushMicrotasks();
          expect(mockBegin.mock.calls.length + mockBeginAudio.mock.calls.length).toBe(callsBefore);
        } finally {
          for (const item of held) {
            if (!item.released) item.lease.release('completed');
          }
          if (!stopped) await source._doStop();
        }
      }),
      fastCheckParams(7919, 50),
    );
  });
});
