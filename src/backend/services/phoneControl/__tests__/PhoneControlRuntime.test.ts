import { EventEmitter } from 'node:events';

import { raceAbort } from '@/backend/utils/raceAbort';
import type { PhoneCompanionContext, PhoneControlSelfCheck } from '@/shared/contracts/phoneControl';
import {
  PreferenceDefaults,
  type PreferenceSchema,
} from '@/shared/data/preference/preferenceSchema';
import { createUniqueModelId } from '@/shared/data/types/model';

import {
  getPhoneControl,
  type PhoneControlNativeModule,
} from '../../../../../modules/phone-control';
import { phoneAvatar } from '../phoneAvatar';
import { PhoneControlDriver } from '../PhoneControlDriver';
import { PhoneControlRuntime } from '../PhoneControlRuntime';
import { PhoneOperatorAgent, type PhoneOperatorDecider } from '../PhoneOperatorAgent';

const ownPackageName = 'com.cherrystudio.app';
const app = { label: 'Notes', packageName: 'com.example.notes' };
const request = {
  goal: 'Read open notes',
  targetPackageName: app.packageName,
  model: { providerId: 'chat', modelId: 'turn' },
  maxSteps: 12,
  provenance: { origin: 'ui', attendance: 'interactive' } as const,
};
const available: PhoneControlSelfCheck = {
  platformSupported: true,
  androidApiLevel: 34,
  manufacturer: 'Test',
  model: 'Test',
  oemFamily: 'other',
  accessibilityEnabled: true,
  overlayPermissionGranted: true,
  batteryOptimizationIgnored: true,
  supportsRestrictedSettingsUnlock: true,
  wirelessDebuggingSettingsAvailable: true,
  helperConnected: true,
  helperStatus: 'connected',
  canCreateVirtualDisplay: true,
  canCaptureScreen: true,
  canDispatchTouch: true,
  supportsIndependentFocus: null,
  supportsImeIsolation: null,
  needsXiaomiSecuritySetting: false,
  needsOemShellSecuritySetting: false,
  recommendedMode: 'virtual_display',
  issues: [],
  checkedAt: 1,
};
type PreferenceKey =
  | Extract<keyof PreferenceSchema, `feature.phone_control.${string}`>
  | 'feature.voice.background_reading';
type Decision = Awaited<ReturnType<PhoneOperatorDecider>>;

function setup({
  preferences,
  selfCheck,
  confirmationTimeoutMs,
}: {
  confirmationTimeoutMs?: number;
  preferences?: Partial<Pick<PreferenceSchema, PreferenceKey>>;
  selfCheck?: Partial<PhoneControlSelfCheck>;
} = {}) {
  const events = new EventEmitter();
  const check = { ...available, ...selfCheck };
  if (!check.accessibilityEnabled) {
    check.canCaptureScreen = false;
    check.recommendedMode = 'foreground_accessibility';
  }
  let foreground = app.packageName;
  const native = {
    ...getPhoneControl(),
    addListener: ((event, listener) => {
      events.on(event, listener);
      return {
        remove: () => {
          events.off(event, listener);
        },
      };
    }) satisfies PhoneControlNativeModule['addListener'],
    getSelfCheck: jest.fn(async () => check),
    reconnectHelper: jest.fn(async () => false),
    startGuidedPairing: jest.fn(async () => true),
    stopGuidedPairing: jest.fn(async () => {}),
    openAppDetailsSettings: jest.fn(async () => true),
    openBatteryOptimizationSettings: jest.fn(async () => true),
    openOemBackgroundSettings: jest.fn(async () => true),
    openOemDeveloperSecuritySettings: jest.fn(async () => true),
    listInstalledApps: jest.fn(async () => [app]),
    setBlockedPackages: jest.fn<Promise<void>, [string[]]>(async () => {}),
    launchApp: jest.fn<Promise<boolean>, [string, number]>(async () => true),
    bringAppToForeground: jest.fn<Promise<boolean>, [string]>(async (name) => {
      foreground = name;
      return true;
    }),
    bringCherryToForeground: jest.fn(async () => true),
    performAction: jest.fn<
      Promise<{ ok: boolean }>,
      Parameters<PhoneControlNativeModule['performAction']>
    >(async () => ({ ok: true })),
    captureState: jest.fn<
      ReturnType<PhoneControlNativeModule['captureState']>,
      Parameters<PhoneControlNativeModule['captureState']>
    >(async (displayId, includeScreenshot) => ({
      packageName: displayId === 0 ? foreground : app.packageName,
      appLabel: app.label,
      displayId,
      width: 360,
      height: 640,
      uiTree: [],
      capturedAt: 1,
      screenshotBase64: includeScreenshot && check.canCaptureScreen ? 'bm90ZXM=' : undefined,
    })),
    createVirtualDisplay: jest.fn(async () => ({
      displayId: 8,
      independentFocusSupported: true,
      imeIsolationSupported: true,
    })),
    getVirtualDisplayStatus: jest.fn(async () => ({
      displayId: 8,
      independentFocusSupported: true,
      imeIsolationSupported: true,
    })),
    destroyVirtualDisplay: jest.fn(async () => {}),
    setAudioMuted: jest.fn(async () => true),
    moveTaskToMain: jest.fn(async () => -1),
    returnTaskToVirtual: jest.fn(async () => false),
    sendKey: jest.fn(async () => true),
    setPreviewRedacted: jest.fn(async () => {}),
    repairAccessibility: jest.fn(async () => true),
    setForegroundControl: jest.fn(async (_active: boolean, _completed: boolean) => {}),
    updateCapsule: jest.fn<Promise<boolean>, Parameters<PhoneControlNativeModule['updateCapsule']>>(
      async () => true,
    ),
    hideCapsule: jest.fn(async () => {}),
  };
  const driver = new PhoneControlDriver(native);
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<Decision>();
  const decide = jest.fn<ReturnType<PhoneOperatorDecider>, Parameters<PhoneOperatorDecider>>(
    (_input, signal) => {
      entered.resolve();
      return raceAbort(finish.promise, signal);
    },
  );
  const keepAliveRelease = jest.fn();
  const screenAwakeRelease = jest.fn();
  const keepAlive = { acquire: jest.fn(() => ({ release: keepAliveRelease })) };
  const screenAwake = { acquire: jest.fn(() => ({ release: screenAwakeRelease })) };
  const values = { ...PreferenceDefaults, 'feature.phone_control.enabled': true, ...preferences };
  const prepareDecision = jest.fn(async () => decide);
  const speak = jest.fn(async () => {});
  const runtime = new PhoneControlRuntime({
    speak,
    driver,
    confirmationTimeoutMs,
    operator: new PhoneOperatorAgent(driver, prepareDecision),
    ownPackageName,
    preference: {
      get: async (key) => values[key],
      readCached: (key) => values[key],
      subscribeChange: (key) => (listener) => {
        events.on(key, listener);
        return () => {
          events.off(key, listener);
        };
      },
    },
    keepAlive,
    screenAwake,
  });
  return {
    runtime,
    speak,
    native,
    events,
    prepareDecision,
    keepAlive,
    screenAwake,
    keepAliveRelease,
    screenAwakeRelease,
    disable() {
      values['feature.phone_control.enabled'] = false;
      events.emit('feature.phone_control.enabled');
    },
    block(packageName: string) {
      values['feature.phone_control.blocked_packages'] = [packageName];
      events.emit('feature.phone_control.blocked_packages');
    },
    entered: entered.promise,
    async start() {
      const result = runtime.runTask(request, new AbortController().signal);
      await entered.promise;
      return { result };
    },
    complete() {
      finish.resolve({ type: 'complete', summary: 'Read-back confirmed the notes' });
    },
    decide,
  };
}

test('locks the runtime before preparation and accepts new tasks after cleanup', async () => {
  const { runtime, native, complete } = setup();
  const first = runtime.runTask(request, new AbortController().signal);
  const firstTaskId = runtime.getSnapshot().taskId;
  await expect(
    runtime.runTask({ ...request, goal: 'Open another note' }, new AbortController().signal),
  ).resolves.toEqual({
    status: 'error',
    summary: 'Another Phone Control task is already active.',
    steps: [],
  });
  expect(runtime.getSnapshot()).toMatchObject({ taskId: firstTaskId, goal: request.goal });
  complete();
  await expect(first).resolves.toMatchObject({ status: 'completed' });
  expect(native.launchApp).toHaveBeenCalledTimes(1);
  await expect(runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'completed',
  });
  expect(runtime.getSnapshot().taskId).not.toBe(firstTaskId);
  expect(native.launchApp).toHaveBeenCalledTimes(2);
});

test.each([
  'openAppDetailsSettings',
  'openBatteryOptimizationSettings',
  'openOemBackgroundSettings',
  'openOemDeveloperSecuritySettings',
] as const)('%s reports the native settings outcome', async (openSettings) => {
  const { runtime, native } = setup();
  native[openSettings].mockResolvedValueOnce(false);

  await expect(runtime[openSettings]()).resolves.toBe(false);
  await expect(runtime[openSettings]()).resolves.toBe(true);
});

test.each([31, 32, 33])(
  'uses a secondary display with shared focus on Android API %i',
  async (androidApiLevel) => {
    const task = setup({
      selfCheck: { androidApiLevel, supportsRestrictedSettingsUnlock: androidApiLevel >= 33 },
      preferences: { 'feature.phone_control.mode': 'virtual_display' },
    });
    const { runtime, native } = task;
    native.createVirtualDisplay.mockResolvedValueOnce({
      displayId: 8,
      independentFocusSupported: false,
      imeIsolationSupported: false,
    });
    task.complete();

    await expect(runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
      status: 'completed',
    });
    expect(native.launchApp).toHaveBeenCalledWith(app.packageName, 8);
    expect(native.captureState).toHaveBeenCalledWith(8, true);
    expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
  },
);

test.each(['foreground_accessibility', 'virtual_display'] as const)(
  'blocks %s before launch or capture when accessibility is off',
  async (mode) => {
    const task = setup({
      preferences: { 'feature.phone_control.mode': mode },
      selfCheck: { accessibilityEnabled: false },
    });
    task.complete();
    await expect(
      task.runtime.runTask(request, new AbortController().signal),
    ).resolves.toMatchObject({
      status: 'error',
      summary: expect.stringContaining('accessibility service'),
    });
    expect(task.native.createVirtualDisplay).not.toHaveBeenCalled();
    expect(task.native.launchApp).not.toHaveBeenCalled();
    expect(task.native.captureState).not.toHaveBeenCalled();
    expect(task.prepareDecision).not.toHaveBeenCalled();
  },
);

test.each([
  [false, 'virtual_display'],
  [true, 'foreground_accessibility'],
  [false, 'foreground_accessibility'],
] as const)('refuses privileged reconnect when enabled=%s and mode=%s', async (enabled, mode) => {
  const { runtime, native } = setup({
    preferences: { 'feature.phone_control.enabled': enabled, 'feature.phone_control.mode': mode },
    selfCheck: { helperConnected: false, helperStatus: 'disconnected' },
  });
  await runtime.runSelfCheck();
  await expect(runtime.reconnectHelper()).resolves.toBe(false);
  expect(native.reconnectHelper).not.toHaveBeenCalled();
});

test('only background execution reconnects, then checks actual capabilities before display creation', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  const offline = {
    ...available,
    helperConnected: false,
    helperStatus: 'disconnected' as const,
    canDispatchTouch: false,
  };
  native.getSelfCheck.mockResolvedValueOnce(offline).mockResolvedValueOnce(offline);
  await runtime.runSelfCheck();
  expect(native.reconnectHelper).not.toHaveBeenCalled();
  native.reconnectHelper.mockResolvedValueOnce(true);
  task.complete();
  await expect(runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'completed',
  });
  expect(native.reconnectHelper).toHaveBeenCalledTimes(1);
  expect(native.getSelfCheck).toHaveBeenCalledTimes(3);
  expect(runtime.getSnapshot().lastSelfCheck?.helperConnected).toBe(true);
  expect(native.launchApp).toHaveBeenCalledWith(app.packageName, 8);
});

test('a reconnect reply cannot override an unconfirmed helper or a revoked service', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  native.getSelfCheck
    .mockResolvedValueOnce({ ...available, helperConnected: false, helperStatus: 'disconnected' })
    .mockResolvedValueOnce({
      ...available,
      accessibilityEnabled: false,
      canCaptureScreen: false,
      recommendedMode: 'foreground_accessibility',
    });
  native.reconnectHelper.mockResolvedValueOnce(true);
  await expect(runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'error',
  });
  expect(native.createVirtualDisplay).not.toHaveBeenCalled();
  expect(native.captureState).not.toHaveBeenCalled();
});

test('uses helper touch input when accessibility is available without foreground gestures', async () => {
  const task = setup({
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
    selfCheck: { canDispatchTouch: false },
  });
  task.complete();
  await expect(task.runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'completed',
  });
  expect(task.native.launchApp).toHaveBeenCalledWith(app.packageName, 8);
  expect(task.native.captureState).toHaveBeenCalledWith(8, true);
  expect(task.native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
});

test('requires foreground accessibility and touch for explicit foreground execution', async () => {
  const task = setup({ selfCheck: { canDispatchTouch: false } });
  await expect(task.runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'error',
    summary:
      'Phone Control requires a supported Android device with its accessibility service enabled.',
  });
  expect(task.native.launchApp).not.toHaveBeenCalled();
  expect(task.native.captureState).not.toHaveBeenCalled();
});

test('a resume during background setup cannot restore the target on the main screen', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  const result = runtime.runTask(request, new AbortController().signal);
  await runtime.pauseTask();
  await expect(runtime.resumeTask()).resolves.toBe(true);
  task.complete();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
  expect(native.bringAppToForeground).not.toHaveBeenCalled();
  expect(native.captureState.mock.calls.every(([id]) => id === 8)).toBe(true);
});

test('requires a resolved app for background tasks before opening any display', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  task.complete();
  const result = await task.runtime.runTask(
    { ...request, targetPackageName: undefined },
    new AbortController().signal,
  );
  expect(result).toMatchObject({
    status: 'error',
    summary: expect.stringMatching(/app_name.*package_name/),
    steps: [],
  });
  expect(task.native.createVirtualDisplay).not.toHaveBeenCalled();
  expect(task.native.launchApp).not.toHaveBeenCalled();
  expect(task.native.captureState).not.toHaveBeenCalled();
  expect(task.prepareDecision).not.toHaveBeenCalled();
});

test.each(['stop', 'dispose'] as const)(
  'publishes guided pairing progress, refreshes capabilities on connection and releases the listener on %s',
  async (end) => {
    const { runtime, native, events } = setup({
      selfCheck: { helperStatus: 'disconnected', helperConnected: false },
    });
    const searching = { phase: 'searching', updatedAt: 1 };
    const connected = { phase: 'connected', updatedAt: 3 };
    const idle = { phase: 'idle', updatedAt: 4 };
    native.stopGuidedPairing.mockImplementation(async () => {
      events.emit('onPairingStatusChanged', idle);
    });
    native.startGuidedPairing.mockImplementation(async () => {
      events.emit('onPairingStatusChanged', searching);
      return true;
    });
    await runtime.runSelfCheck();
    await expect(runtime.startGuidedPairing()).resolves.toBe(true);
    expect(runtime.getSnapshot().pairingStatus).toEqual(searching);
    const codeReady = { phase: 'code_ready', pairingPort: 32768, updatedAt: 2 };
    events.emit('onPairingStatusChanged', codeReady);
    expect(runtime.getSnapshot().pairingStatus).toEqual(codeReady);
    expect(native.getSelfCheck).toHaveBeenCalledTimes(1);
    native.getSelfCheck.mockResolvedValueOnce(available);
    const refreshed = Promise.withResolvers<void>();
    const unsubscribe = runtime.subscribe(() => {
      if (runtime.getSnapshot().lastSelfCheck?.helperStatus === 'connected') refreshed.resolve();
    });
    events.emit('onPairingStatusChanged', connected);
    expect(runtime.getSnapshot().pairingStatus).toEqual(connected);
    await refreshed.promise;
    unsubscribe();

    if (end === 'stop') await runtime.stopGuidedPairing();
    else await runtime.dispose();
    expect(native.stopGuidedPairing).toHaveBeenCalledTimes(1);
    expect(events.listenerCount('onPairingStatusChanged')).toBe(0);
    const snapshot = runtime.getSnapshot();
    expect(snapshot.pairingStatus).toEqual(idle);
    events.emit('onPairingStatusChanged', connected);
    expect(runtime.getSnapshot()).toBe(snapshot);
    expect(native.getSelfCheck).toHaveBeenCalledTimes(2);
  },
);

test.each(['connected', 'error', 'cancelled', 'idle', 'stop', 'dispose'] as const)(
  'releases the guided pairing lease once on %s (keeping lease alive across retryable failed phase)',
  async (phase) => {
    const { runtime, events, native, keepAlive, keepAliveRelease } = setup();
    native.startGuidedPairing.mockImplementation(async () => {
      expect(keepAlive.acquire).toHaveBeenCalledWith('phone-control-pairing');
      events.emit('onPairingStatusChanged', { phase: 'searching', updatedAt: 1 });
      return true;
    });
    await runtime.startGuidedPairing();
    await runtime.startGuidedPairing();
    expect(keepAlive.acquire).toHaveBeenCalledTimes(1);
    expect(native.startGuidedPairing).toHaveBeenCalledTimes(1);
    events.emit('onPairingStatusChanged', { phase: 'code_ready', updatedAt: 2 });
    events.emit('onPairingStatusChanged', {
      phase: 'failed',
      message: 'invalid_pairing_code',
      updatedAt: 2.5,
    });
    expect(keepAliveRelease).not.toHaveBeenCalled();
    if (phase === 'stop') await runtime.stopGuidedPairing();
    else if (phase === 'dispose') await runtime.dispose();
    else events.emit('onPairingStatusChanged', { phase, updatedAt: 3 });
    expect(keepAliveRelease).toHaveBeenCalledTimes(1);
    await runtime.dispose();
    expect(keepAliveRelease).toHaveBeenCalledTimes(1);
  },
);

test('bounds pairing protection to 300 seconds and clears timers when restarting', async () => {
  jest.useFakeTimers();
  const { runtime, keepAliveRelease } = setup();
  try {
    await runtime.startGuidedPairing();
    jest.advanceTimersByTime(5000);
    await runtime.stopGuidedPairing();
    await runtime.startGuidedPairing();
    jest.advanceTimersByTime(299999);
    expect(keepAliveRelease).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    expect(keepAliveRelease).toHaveBeenCalledTimes(2);
    await runtime.stopGuidedPairing();
    expect(keepAliveRelease).toHaveBeenCalledTimes(2);
  } finally {
    await runtime.dispose();
    jest.useRealTimers();
  }
});

test('releases the listener after a refused start and can start pairing again', async () => {
  const { runtime, native, events, keepAliveRelease } = setup();
  native.startGuidedPairing.mockResolvedValueOnce(false);
  await expect(runtime.startGuidedPairing()).resolves.toBe(false);
  expect(keepAliveRelease).toHaveBeenCalledTimes(1);
  expect(events.listenerCount('onPairingStatusChanged')).toBe(0);
  await expect(runtime.startGuidedPairing()).resolves.toBe(true);
  expect(events.listenerCount('onPairingStatusChanged')).toBe(1);
  await runtime.stopGuidedPairing();
});

test('a failed post-pairing check cannot leave a stale connected notification', async () => {
  const { runtime, native, events } = setup();
  await runtime.runSelfCheck();
  await runtime.startGuidedPairing();
  native.getSelfCheck.mockRejectedValueOnce(new Error('offline'));
  const refreshed = Promise.withResolvers<void>();
  const unsubscribe = runtime.subscribe(() => {
    if (!runtime.getSnapshot().lastSelfCheck) refreshed.resolve();
  });
  events.emit('onPairingStatusChanged', { phase: 'connected', updatedAt: 3 });
  await refreshed.promise;
  unsubscribe();
  expect(runtime.getSnapshot().pairingStatus).toBeNull();
  await runtime.dispose();
});

test('only the latest self-check failure invalidates previously confirmed readiness', async () => {
  const { runtime, native } = setup();
  const previous = Promise.withResolvers<PhoneControlSelfCheck>();
  native.getSelfCheck.mockReturnValueOnce(previous.promise);
  const stale = runtime.runSelfCheck();
  await runtime.runSelfCheck();
  previous.reject(new Error('stale'));
  await expect(stale).rejects.toThrow('stale');
  expect(runtime.getSnapshot().lastSelfCheck?.helperConnected).toBe(true);
  native.getSelfCheck.mockRejectedValueOnce(new Error('offline'));
  await expect(runtime.runSelfCheck()).rejects.toThrow('offline');
  expect(runtime.getSnapshot().lastSelfCheck).toBeNull();
  await runtime.runSelfCheck();
  expect(runtime.getSnapshot().lastSelfCheck?.helperConnected).toBe(true);
  await runtime.dispose();
});

test('a delayed pre-pairing self-check cannot overwrite the connected helper status', async () => {
  const { runtime, native, events } = setup();
  const previous = Promise.withResolvers<PhoneControlSelfCheck>();
  native.getSelfCheck.mockReturnValueOnce(previous.promise);
  const stale = runtime.runSelfCheck();
  await runtime.startGuidedPairing();
  const refreshed = Promise.withResolvers<void>();
  const unsubscribe = runtime.subscribe(() => {
    if (runtime.getSnapshot().lastSelfCheck?.helperConnected) refreshed.resolve();
  });
  events.emit('onPairingStatusChanged', { phase: 'connected', updatedAt: 1 });
  await refreshed.promise;
  previous.resolve({ ...available, helperStatus: 'disconnected', helperConnected: false });
  await stale;
  expect(runtime.getSnapshot().lastSelfCheck?.helperStatus).toBe('connected');
  unsubscribe();
  await runtime.dispose();
});

test('serializes a pending native pairing start with stop and restart', async () => {
  const { runtime, native, events } = setup();
  const started = Promise.withResolvers<boolean>();
  native.startGuidedPairing.mockReturnValueOnce(started.promise);
  const first = runtime.startGuidedPairing();
  const stop = runtime.stopGuidedPairing();
  const second = runtime.startGuidedPairing();
  started.resolve(true);
  await expect(Promise.all([first, stop, second])).resolves.toEqual([true, undefined, true]);
  const [firstStart, secondStart] = native.startGuidedPairing.mock.invocationCallOrder;
  const [stopped] = native.stopGuidedPairing.mock.invocationCallOrder;
  expect(stopped).toBeGreaterThan(firstStart!);
  expect(stopped).toBeLessThan(secondStart!);
  expect(events.listenerCount('onPairingStatusChanged')).toBe(1);
  await runtime.dispose();
  await expect(runtime.startGuidedPairing()).resolves.toBe(false);
  expect(events.listenerCount('onPairingStatusChanged')).toBe(0);
});

test('a protected Cherry window event permits an untargeted foreground launch', async () => {
  const { runtime, native, events, decide, complete } = setup();
  const cherry = {
    displayId: 0,
    packageName: ownPackageName,
    blockedReason: 'protected_app' as const,
    uiTree: [],
    width: 360,
    height: 640,
    capturedAt: 1,
  };
  native.captureState
    .mockImplementationOnce(async () => {
      events.emit('onWindowStateEvent', cherry);
      return cherry;
    })
    .mockResolvedValueOnce(cherry);
  decide.mockImplementationOnce(async () => {
    expect(runtime.getSnapshot().targetPackageName).toBeNull();
    return {
      type: 'action',
      action: { type: 'launch_app', packageName: app.packageName },
      description: 'Open Notes',
    };
  });
  complete();
  const unsubscribe = runtime.subscribe(() => {
    if (runtime.getSnapshot().status === 'waiting_user') void runtime.stopTask();
  });
  const result = await runtime.runTask(
    { ...request, targetPackageName: undefined },
    new AbortController().signal,
  );
  unsubscribe();
  expect(result).toMatchObject({ status: 'completed', steps: [{ action: 'launch_app' }] });
  expect(native.performAction).toHaveBeenCalledWith({
    type: 'launch_app',
    packageName: app.packageName,
    displayId: 0,
    expectedPackageName: undefined,
  });
});

test('ignores protected Cherry window events and captures during foreground cold start', async () => {
  const { runtime, native, events, complete, decide } = setup();
  const cherry = {
    displayId: 0,
    packageName: ownPackageName,
    blockedReason: 'protected_app' as const,
  };
  native.launchApp.mockImplementationOnce(async () => {
    events.emit('onWindowStateEvent', cherry);
    return true;
  });
  native.captureState.mockResolvedValueOnce({
    ...cherry,
    uiTree: [],
    width: 360,
    height: 640,
    capturedAt: 1,
  });
  complete();
  const unsubscribe = runtime.subscribe(() => {
    if (runtime.getSnapshot().status === 'waiting_user') void runtime.stopTask();
  });
  await expect(runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'completed',
  });
  unsubscribe();
  expect(decide.mock.calls[0]?.[0].observation.packageName).toBe(app.packageName);
});

test.each([
  [{ helperConnected: false, helperStatus: 'disconnected' }, 'wireless_shell_disconnected'],
  [
    { helperConnected: false, helperStatus: 'disconnected', canDispatchTouch: false },
    'wireless_shell_disconnected',
  ],
  [{ helperConnected: false, helperStatus: 'connected' }, 'wireless_shell_disconnected'],
  [{ canCreateVirtualDisplay: false }, 'virtual_display_unavailable'],
  [{}, 'virtual_display_creation_failed'],
] as const)(
  'never runs background work on display zero when setup fails (%j)',
  async (selfCheck, reason) => {
    const task = setup({
      selfCheck,
      preferences: { 'feature.phone_control.mode': 'virtual_display' },
    });
    const { native, runtime } = task;
    native.createVirtualDisplay.mockRejectedValueOnce(new Error('Unavailable'));
    task.complete();
    await expect(runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
      status: 'error',
      summary: expect.stringContaining(reason),
      steps: [],
    });
    expect(native.createVirtualDisplay).toHaveBeenCalledTimes(
      reason === 'virtual_display_creation_failed' ? 1 : 0,
    );
    expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(
      reason === 'virtual_display_creation_failed' ? 1 : 0,
    );
    expect(native.launchApp).not.toHaveBeenCalled();
    expect(native.captureState).not.toHaveBeenCalled();
    expect(task.prepareDecision).not.toHaveBeenCalled();
  },
);

test.each(['lost display', 'handoff'] as const)(
  'recreates the virtual display before resuming after %s',
  async (scenario) => {
    const task = setup({
      preferences: {
        'feature.phone_control.mode': 'virtual_display',
        'feature.phone_control.keep_screen_awake': false,
      },
      selfCheck: { canDispatchTouch: false },
    });
    const { runtime, native, events } = task;
    const { result } = await task.start();
    const disconnected = {
      ...available,
      helperConnected: false,
      helperStatus: 'disconnected' as const,
    };
    if (scenario === 'lost display') {
      const paused = Promise.withResolvers<void>();
      const unsubscribe = runtime.subscribe(() => {
        if (runtime.getSnapshot().pauseReason === 'shell_disconnected') paused.resolve();
      });
      native.getSelfCheck.mockResolvedValueOnce(disconnected);
      native.captureState.mockResolvedValueOnce(null);
      events.emit('onWindowStateEvent', {
        displayId: 8,
        packageName: app.packageName,
        activityName: 'NewWindow',
      });
      await paused.promise;
      unsubscribe();
      expect(runtime.getSnapshot()).toMatchObject({
        status: 'waiting_user',
        mode: 'virtual_display',
      });
    } else {
      events.emit('onWindowStateEvent', { displayId: 8, blockedReason: 'system_dialog' });
      await expect(runtime.bringTargetAppToForeground()).resolves.toBe(true);
      expect(runtime.getSnapshot()).toMatchObject({
        status: 'waiting_user',
        mode: 'foreground_accessibility',
        displayId: 0,
        pipState: 'collapsed',
      });
    }
    native.getSelfCheck.mockResolvedValueOnce(disconnected);
    await expect(runtime.resumeTask()).resolves.toBe(false);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'waiting_user',
      pauseReason: 'shell_disconnected',
    });
    expect(native.launchApp).toHaveBeenCalledTimes(1);
    expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
    native.createVirtualDisplay.mockResolvedValueOnce({
      displayId: 9,
      independentFocusSupported: true,
      imeIsolationSupported: true,
    });
    const launched = Promise.withResolvers<boolean>();
    const launching = Promise.withResolvers<void>();
    native.launchApp.mockImplementationOnce(async () => {
      launching.resolve();
      return launched.promise;
    });
    expect(native.reconnectHelper).toHaveBeenCalledTimes(1);
    native.getSelfCheck.mockResolvedValueOnce(disconnected);
    native.reconnectHelper.mockResolvedValueOnce(true);
    const resume = runtime.resumeTask();
    const again = runtime.resumeTask();
    await launching.promise;
    expect(native.reconnectHelper).toHaveBeenCalledTimes(2);
    expect(runtime.getSnapshot().status).toBe('waiting_user');
    expect(native.createVirtualDisplay).toHaveBeenCalledTimes(2);
    expect(native.createVirtualDisplay).toHaveBeenLastCalledWith({ keepScreenAwake: false });
    expect(native.launchApp).toHaveBeenLastCalledWith(app.packageName, 9);
    expect(native.captureState.mock.calls.filter(([id]) => id === 0)).toEqual([[0, false]]);
    launched.resolve(true);
    await expect(resume).resolves.toBe(true);
    await again;
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'running',
      mode: 'virtual_display',
      displayId: 9,
    });
    task.complete();
    await expect(result).resolves.toMatchObject({ status: 'completed' });
    expect(native.captureState).toHaveBeenLastCalledWith(9, true);
    expect(native.captureState.mock.calls.filter(([id]) => id === 0)).toEqual([[0, false]]);
    expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(2);
  },
);

test.each([
  'launch failed',
  'create failed',
  'blocked during creation',
  'stop during creation',
] as const)('does not resume a failed or expired virtual restoration (%s)', async (scenario) => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  const { result } = await task.start();
  await runtime.bringTargetAppToForeground();
  native.createVirtualDisplay.mockImplementationOnce(async () => {
    if (scenario === 'create failed') throw new Error('offline');
    if (scenario === 'blocked during creation') task.block(app.packageName);
    if (scenario === 'stop during creation') void runtime.stopTask();
    return { displayId: 9, independentFocusSupported: true, imeIsolationSupported: true };
  });
  native.launchApp.mockResolvedValueOnce(false);
  await expect(runtime.resumeTask()).resolves.toBe(false);
  if (scenario === 'launch failed' || scenario === 'create failed') {
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'waiting_user',
      pauseReason: scenario === 'launch failed' ? 'app_conflict' : 'shell_disconnected',
    });
  }
  await runtime.stopTask();
  await result;
  expect(native.launchApp).toHaveBeenCalledTimes(scenario === 'launch failed' ? 2 : 1);
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(2);
  expect(native.captureState.mock.calls.filter(([id]) => id === 0)).toEqual([[0, false]]);
});

test.each([
  [createUniqueModelId('vision', 'preferred'), { providerId: 'vision', modelId: 'preferred' }],
  ['', undefined],
  [null, undefined],
])('uses the current turn with optional stored vision preference %j', async (saved, expected) => {
  const task = setup({ preferences: { 'feature.phone_control.vision_model_id': saved } });
  const { result } = await task.start();
  task.complete();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
  expect(task.prepareDecision).toHaveBeenCalledWith(
    request.model,
    expect.any(AbortSignal),
    expected,
  );
});

test('keeps the same external-store snapshot until an observable value changes', async () => {
  const { runtime } = setup();
  const initial = runtime.getSnapshot();
  const listener = jest.fn(runtime.getSnapshot);
  const unsubscribe = runtime.subscribe(listener);
  expect(runtime.getSnapshot()).toBe(initial);
  runtime.setPipState('closed');
  expect(runtime.getSnapshot()).toBe(initial);
  expect(listener).not.toHaveBeenCalled();

  runtime.setPipState('expanded');
  const changed = runtime.getSnapshot();
  expect(changed).not.toBe(initial);
  expect(initial.pipState).toBe('closed');
  expect(changed.pipState).toBe('expanded');
  expect(listener.mock.results[0]?.value).toBe(changed);
  expect(runtime.getSnapshot()).toBe(changed);

  unsubscribe();
  await runtime.runSelfCheck();
  expect(runtime.getSnapshot()).not.toBe(changed);
  expect(runtime.getSnapshot()).toBe(runtime.getSnapshot());
  expect(listener).toHaveBeenCalledTimes(1);
});

test.each(['completion', 'stop', 'dispose'] as const)(
  'releases task leases and native resources on %s',
  async (end) => {
    const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
    const { runtime, native, events } = task;
    const { result } = await task.start();
    expect(runtime.getSnapshot()).toMatchObject({ mode: 'virtual_display', displayId: 8 });
    expect(task.keepAlive.acquire).toHaveBeenCalledWith('phone-control', expect.any(Function));
    expect(task.screenAwake.acquire).toHaveBeenCalledWith('phone-control');
    expect(task.keepAliveRelease).not.toHaveBeenCalled();
    expect(task.screenAwakeRelease).not.toHaveBeenCalled();

    if (end === 'completion') task.complete();
    else if (end === 'stop') await runtime.stopTask();
    else await runtime.dispose();

    const status = end === 'completion' ? 'completed' : 'stopped';
    await expect(result).resolves.toMatchObject({ status });
    if (end === 'completion') {
      expect(runtime.getSnapshot()).toMatchObject({
        status,
        displayId: null,
        capsuleState: 'pill',
      });
      expect(native.updateCapsule).toHaveBeenLastCalledWith(
        expect.objectContaining({ state: 'pill', completed: true }),
      );
      expect(native.hideCapsule).not.toHaveBeenCalled();
    } else {
      expect(runtime.getSnapshot()).toMatchObject({
        status,
        displayId: null,
        capsuleState: 'hidden',
        latestScreenshotBase64: null,
      });
      expect(native.hideCapsule).toHaveBeenCalledTimes(1);
    }
    expect(task.keepAliveRelease).toHaveBeenCalledTimes(1);
    expect(task.keepAliveRelease).toHaveBeenCalledWith(
      status === 'completed' ? 'completed' : undefined,
    );
    expect(task.screenAwakeRelease).toHaveBeenCalledTimes(1);
    expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
    expect(native.setAudioMuted).toHaveBeenCalledWith(app.packageName, true);
    expect(native.setAudioMuted).toHaveBeenLastCalledWith(app.packageName, false);
    expect(events.eventNames()).toEqual([]);
    if (end === 'dispose') {
      await expect(runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
        status: 'stopped',
      });
      expect(task.keepAlive.acquire).toHaveBeenCalledTimes(1);
    }
  },
);

test('rechecks accessibility and replaces a display lost during a manual pause', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  const { result } = await task.start();
  await runtime.pauseTask();
  expect(runtime.getSnapshot().pipState).toBe('collapsed');
  native.getSelfCheck.mockResolvedValueOnce({
    ...available,
    accessibilityEnabled: false,
    canCaptureScreen: false,
    recommendedMode: 'foreground_accessibility',
  });
  await expect(runtime.resumeTask()).resolves.toBe(false);
  expect(native.reconnectHelper).not.toHaveBeenCalled();
  expect(native.captureState).toHaveBeenCalledTimes(1);
  native.getSelfCheck.mockResolvedValueOnce({
    ...available,
    helperStatus: 'disconnected',
    helperConnected: false,
    canDispatchTouch: false,
  });
  native.reconnectHelper.mockResolvedValueOnce(true);
  native.createVirtualDisplay.mockResolvedValueOnce({
    displayId: 9,
    independentFocusSupported: true,
    imeIsolationSupported: true,
  });
  await expect(runtime.resumeTask()).resolves.toBe(true);
  expect(native.reconnectHelper).toHaveBeenCalledTimes(1);
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(native.launchApp).toHaveBeenLastCalledWith(app.packageName, 9);
  task.complete();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
  expect(native.captureState).toHaveBeenLastCalledWith(9, true);
});

test('native touch and capsule events pause, resume, reveal and stop the active task', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native, events } = task;
  const { result } = await task.start();
  expect(native.updateCapsule).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'pill', busy: true }),
  );
  expect(runtime.getSnapshot()).toMatchObject({
    pipState: 'collapsed',
    latestScreenshotBase64: 'bm90ZXM=',
  });

  events.emit('onPhoneControlCapsuleAction', { action: 'open' });
  // Switching back to Cherry keeps the user's current PiP state and never auto-expands.
  expect(runtime.getSnapshot().pipState).toBe('collapsed');
  events.emit('onUserTouchInterrupt', { displayId: 0, reason: 'user_interrupt' });
  expect(runtime.getSnapshot().status).toBe('running');

  const card = Promise.withResolvers<Parameters<PhoneControlNativeModule['updateCapsule']>[0]>();
  native.updateCapsule.mockImplementationOnce(async (update) => {
    card.resolve(update);
    return true;
  });
  events.emit('onUserTouchInterrupt', { displayId: 8, reason: 'user_interrupt' });
  await expect(card.promise).resolves.toMatchObject({ state: 'card', needUser: true, busy: false });
  expect(runtime.getSnapshot()).toMatchObject({
    status: 'paused',
    pauseReason: 'user_interrupt',
    latestScreenshotBase64: 'bm90ZXM=',
  });

  const resumed = Promise.withResolvers<void>();
  const unsubscribe = runtime.subscribe(() => {
    if (runtime.getSnapshot().status === 'running') resumed.resolve();
  });
  events.emit('onPhoneControlCapsuleAction', { action: 'user_done' });
  await resumed.promise;
  unsubscribe();
  expect(native.reconnectHelper).not.toHaveBeenCalled();
  expect(native.createVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(runtime.getSnapshot()).toMatchObject({ status: 'running', pauseReason: null });
  events.emit('onUserTouchInterrupt', { displayId: 0, reason: 'app_conflict' });
  expect(runtime.getSnapshot()).toMatchObject({
    status: 'waiting_user',
    pauseReason: 'app_conflict',
  });

  events.emit('onPhoneControlCapsuleAction', { action: 'stop' });
  await expect(result).resolves.toMatchObject({ status: 'stopped' });
});

test.each([
  ['capsule preference is off', { 'feature.phone_control.floating_capsule_enabled': false }, {}],
  ['overlay permission is absent', {}, { overlayPermissionGranted: false }],
] as const)(
  'does not present the floating capsule when %s',
  async (_scenario, preferences, selfCheck) => {
    const task = setup({
      preferences: { ...preferences, 'feature.phone_control.keep_screen_awake': false },
      selfCheck,
    });
    const { result } = await task.start();
    expect(task.runtime.getSnapshot().capsuleState).toBe('hidden');
    await task.runtime.pauseTask();
    expect(task.runtime.getSnapshot()).toMatchObject({ status: 'paused', capsuleState: 'hidden' });
    await task.runtime.stopTask();
    await result;
    expect(task.native.updateCapsule).not.toHaveBeenCalled();
    expect(task.native.hideCapsule).not.toHaveBeenCalled();
    expect(task.screenAwake.acquire).not.toHaveBeenCalled();
    expect(task.keepAlive.acquire).toHaveBeenCalledTimes(1);
    expect(task.keepAliveRelease).toHaveBeenCalledTimes(1);
  },
);

test.each(['review_confirm', 'open_confirmation'])(
  'foreground review via %s opens its conversation and verifies the restored app before dispatch',
  async (action) => {
    const task = setup();
    const { runtime, native, events } = task;
    task.decide
      .mockResolvedValueOnce({
        type: 'action',
        action: { type: 'tap', x: 20, y: 30 },
        description: 'Send the note',
      })
      .mockResolvedValue({ type: 'complete', summary: 'Read-back confirmed the notes' });
    const pending = Promise.withResolvers<string>();
    const unsubscribe = runtime.subscribe(() => {
      const id = runtime.getSnapshot().pendingConfirmation?.id;
      if (id) pending.resolve(id);
    });
    const navigate = jest.fn();
    const release = runtime.subscribeOpenConversation(navigate);
    const result = runtime.runTask(
      { ...request, conversationId: 'notes-chat' },
      new AbortController().signal,
    );
    const id = await pending.promise;
    expect(native.setForegroundControl).toHaveBeenLastCalledWith(false, false);
    events.emit('onPhoneControlCapsuleAction', { action });
    expect(native.bringCherryToForeground).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('notes-chat');
    expect(runtime.getSnapshot().pipState).toBe('collapsed');
    release();
    events.emit('onWindowStateEvent', { displayId: 0, packageName: ownPackageName });
    events.emit('onUserTouchInterrupt', { displayId: 0, reason: 'user_interrupt' });
    expect(runtime.getSnapshot().pendingConfirmation?.id).toBe(id);
    expect(native.performAction).not.toHaveBeenCalled();

    // The originating Cherry screen can still be visible just after Android accepts the launch.
    native.captureState.mockResolvedValueOnce({
      displayId: 0,
      packageName: ownPackageName,
      blockedReason: 'protected_app',
      width: 360,
      height: 640,
      uiTree: [],
      capturedAt: 2,
    });
    native.bringAppToForeground.mockImplementationOnce(async (packageName) => {
      events.emit('onWindowStateEvent', { displayId: 0, packageName });
      return true;
    });
    await runtime.respondToConfirmation(id, true);
    await expect(result).resolves.toMatchObject({ status: 'completed' });
    expect(native.setForegroundControl.mock.calls).toEqual([
      [true, false],
      [false, false],
      [true, false],
      [false, true],
    ]);
    expect(native.bringAppToForeground).toHaveBeenCalledWith(app.packageName);
    expect(native.performAction).toHaveBeenCalledTimes(1);
    expect(native.performAction).toHaveBeenCalledWith(
      expect.objectContaining({
        displayId: 0,
        expectedPackageName: app.packageName,
        confirmationToken: id,
      }),
    );
    const launchOrder = native.bringAppToForeground.mock.invocationCallOrder.at(-1)!;
    expect(native.captureState.mock.invocationCallOrder[1]).toBeGreaterThan(launchOrder);
    expect(native.captureState.mock.invocationCallOrder[3]).toBeLessThan(
      native.performAction.mock.invocationCallOrder[0]!,
    );
    unsubscribe();
  },
);

test('foreground resume waits for the target app before resuming observations', async () => {
  const task = setup();
  const { runtime, native } = task;
  const { result } = await task.start();
  await runtime.pauseTask();
  const restoring = Promise.withResolvers<boolean>();
  native.bringAppToForeground.mockReturnValueOnce(restoring.promise);

  const resume = runtime.resumeTask();
  expect(runtime.getSnapshot().status).toBe('paused');
  expect(native.bringAppToForeground).toHaveBeenCalledWith(app.packageName);
  expect(native.captureState).toHaveBeenCalledTimes(1);
  restoring.resolve(true);
  await expect(resume).resolves.toBe(true);

  task.complete();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
});

test('disabling the plugin immediately stops an active task and releases leases', async () => {
  const task = setup();
  const { result } = await task.start();
  task.disable();
  expect(task.runtime.getSnapshot().status).toBe('stopped');
  await expect(result).resolves.toMatchObject({ status: 'stopped' });
  expect(task.native.performAction).not.toHaveBeenCalled();
  expect(task.keepAliveRelease).toHaveBeenCalledTimes(1);
  expect(task.events.listenerCount('feature.phone_control.enabled')).toBe(0);
});

test.each(['target changed', 'device locked'] as const)(
  'invalidates a virtual-display confirmation when the %s',
  async (reason) => {
    const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
    const { runtime, native, events } = task;
    task.decide.mockResolvedValueOnce({
      type: 'action',
      action: { type: 'tap', x: 20, y: 30 },
      description: 'Send the note',
    });
    const confirming = Promise.withResolvers<string>();
    const unsubscribe = runtime.subscribe(() => {
      const id = runtime.getSnapshot().pendingConfirmation?.id;
      if (id) confirming.resolve(id);
    });
    const result = runtime.runTask(request, new AbortController().signal);
    const id = await confirming.promise;
    if (reason === 'target changed') {
      events.emit('onWindowStateEvent', { displayId: 8, packageName: 'com.example.other' });
    } else {
      events.emit('onWindowStateEvent', { displayId: 0, blockedReason: 'keyguard' });
    }
    expect(runtime.getSnapshot().pendingConfirmation).toBeNull();
    await runtime.respondToConfirmation(id, true);
    if (reason === 'target changed') await runtime.stopTask();
    await expect(result).resolves.toMatchObject({ status: 'stopped' });
    expect(native.performAction).not.toHaveBeenCalled();
    unsubscribe();
  },
);

test('filters blocked apps for the model and rejects a blocked target before native setup', async () => {
  const task = setup({
    preferences: { 'feature.phone_control.blocked_packages': [app.packageName] },
  });
  await expect(task.runtime.listApps()).resolves.toEqual([]);
  await expect(task.runtime.listInstalledApps()).resolves.toEqual([app]);
  await expect(task.runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'app_blocked',
    targetPackageName: app.packageName,
    steps: [],
  });
  expect(task.native.getSelfCheck).not.toHaveBeenCalled();
  expect(task.native.launchApp).not.toHaveBeenCalled();
  expect(task.native.captureState).not.toHaveBeenCalled();
});

test('waits for the native block list before launching or capturing the target', async () => {
  const packages = ['com.example.private', 'com.example.bank'];
  const task = setup({ preferences: { 'feature.phone_control.blocked_packages': packages } });
  const applied = Promise.withResolvers<void>();
  task.native.setBlockedPackages.mockReturnValueOnce(applied.promise);
  task.complete();
  const result = task.runtime.runTask(request, new AbortController().signal);
  await new Promise(setImmediate);
  expect(task.native.setBlockedPackages).toHaveBeenCalledWith(packages);
  expect(task.native.launchApp).not.toHaveBeenCalled();
  expect(task.native.captureState).not.toHaveBeenCalled();

  applied.resolve();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
  expect(task.native.launchApp).toHaveBeenCalledTimes(1);
  expect(task.native.captureState).toHaveBeenCalled();
});

test('invalidates an observation while a newly blocked split-screen neighbor is synchronized', async () => {
  const task = setup();
  const { result } = await task.start();
  const firstSignal = task.decide.mock.calls[0]![1];
  const applied = Promise.withResolvers<void>();
  task.native.setBlockedPackages.mockReturnValueOnce(applied.promise);
  task.block('com.example.private');
  task.complete();
  await new Promise(setImmediate);
  expect(task.native.setBlockedPackages).toHaveBeenNthCalledWith(1, []);
  expect(task.native.setBlockedPackages).toHaveBeenLastCalledWith(['com.example.private']);
  expect(firstSignal.aborted).toBe(true);
  expect(task.runtime.getSnapshot().latestScreenshotBase64).toBeNull();
  expect(task.native.captureState).toHaveBeenCalledTimes(1);

  applied.resolve();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
  expect(task.native.captureState).toHaveBeenNthCalledWith(2, 0, true);
});

test.each(['startup', 'change'])(
  'fails closed when native block list sync fails on %s',
  async (phase) => {
    const task = setup();
    const active = phase === 'change' ? await task.start() : null;
    task.native.setBlockedPackages.mockRejectedValueOnce(new Error('Sync failed'));
    const result = active?.result ?? task.runtime.runTask(request, new AbortController().signal);
    if (active) task.block('com.example.private');
    task.complete();
    expect(['error', 'stopped']).toContain((await result).status);
    expect(task.native.captureState).toHaveBeenCalledTimes(active ? 1 : 0);
    expect(task.decide).toHaveBeenCalledTimes(active ? 1 : 0);
    expect(task.runtime.getSnapshot().latestScreenshotBase64).toBeNull();
  },
);

test('rejects a blocked observation before publishing a preview or contacting the model', async () => {
  const task = setup({
    preferences: { 'feature.phone_control.blocked_packages': [app.packageName] },
  });
  const screenshots: (string | null)[] = [];
  const unsubscribe = task.runtime.subscribe(() => {
    screenshots.push(task.runtime.getSnapshot().latestScreenshotBase64);
  });
  const result = await task.runtime.runTask(
    { ...request, targetPackageName: undefined },
    new AbortController().signal,
  );
  unsubscribe();
  expect(result).toMatchObject({ status: 'app_blocked', targetPackageName: app.packageName });
  expect(screenshots.every((screenshot) => screenshot === null)).toBe(true);
  expect(task.decide).not.toHaveBeenCalled();
  expect(task.native.performAction).not.toHaveBeenCalled();
});

test('revokes access immediately when the user blocks the current app during a decision', async () => {
  const task = setup();
  const { result } = await task.start();
  task.block(app.packageName);
  await expect(result).resolves.toMatchObject({
    status: 'app_blocked',
    steps: [{ action: 'launch_app' }],
  });
  expect(task.native.setBlockedPackages).toHaveBeenLastCalledWith([app.packageName]);
  expect(task.runtime.getSnapshot().latestScreenshotBase64).toBeNull();
  expect(task.native.performAction).not.toHaveBeenCalled();
  await expect(task.runtime.bringTargetAppToForeground()).resolves.toBe(false);
});

test('returns a safe permission recovery result on APKs without the bridge method', async () => {
  const task = setup();
  await expect(task.runtime.grantRecommendedPermissions()).resolves.toEqual({
    ok: false,
    accessibilityGranted: false,
    batteryWhitelisted: false,
    message: 'shell_grant_unavailable',
  });
});

test('denies payments from non-UI runs even when external confirmations are disabled', async () => {
  const task = setup({ preferences: { 'feature.phone_control.confirm_sensitive_actions': false } });
  task.decide.mockResolvedValue({
    type: 'action',
    action: { type: 'tap', x: 5, y: 5 },
    description: 'Pay €10',
  });

  await expect(
    task.runtime.runTask(
      { ...request, provenance: { origin: 'remote', attendance: 'interactive' } },
      new AbortController().signal,
    ),
  ).resolves.toMatchObject({ status: 'action_denied' });
  expect(task.runtime.getSnapshot().pendingConfirmation).toBeNull();
  expect(task.native.performAction).not.toHaveBeenCalled();
});

test('rejects a blocked launch explicitly even though it was omitted from the model app list', async () => {
  const blockedPackage = 'com.example.private';
  const task = setup({
    preferences: { 'feature.phone_control.blocked_packages': [blockedPackage] },
  });
  task.decide.mockResolvedValue({
    type: 'action',
    action: { type: 'launch_app', packageName: blockedPackage },
    description: 'Open the private app',
  });

  await expect(
    task.runtime.runTask(
      { ...request, targetPackageName: undefined },
      new AbortController().signal,
    ),
  ).resolves.toMatchObject({ status: 'app_blocked', targetPackageName: blockedPackage, steps: [] });
  expect(task.native.launchApp).not.toHaveBeenCalled();
  expect(task.native.performAction).not.toHaveBeenCalled();
});

test('stops on a blocked window event without requesting another observation', async () => {
  const blockedPackage = 'com.example.private';
  const task = setup({
    preferences: { 'feature.phone_control.blocked_packages': [blockedPackage] },
  });
  const { result } = await task.start();
  task.events.emit('onWindowStateEvent', { displayId: 0, packageName: blockedPackage });

  await expect(result).resolves.toMatchObject({
    status: 'app_blocked',
    targetPackageName: blockedPackage,
  });
  expect(task.native.captureState).toHaveBeenCalledTimes(1);
  expect(task.decide).toHaveBeenCalledTimes(1);
  expect(task.native.performAction).not.toHaveBeenCalled();
});

test('rejects a malformed explicit vision model before launch or screen capture', async () => {
  const task = setup({
    preferences: { 'feature.phone_control.vision_model_id': 'invalid-saved-model' },
  });
  task.complete();
  await expect(task.runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'error',
    summary: 'vision_model_unavailable',
  });
  expect(task.prepareDecision).not.toHaveBeenCalled();
  expect(task.native.launchApp).not.toHaveBeenCalled();
  expect(task.native.captureState).not.toHaveBeenCalled();
});

test('user_done waits for the main display to leave the app before recreating the background display', async () => {
  jest.useFakeTimers();
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native, events } = task;
  try {
    const { result } = await task.start();
    const taskId = runtime.getSnapshot().taskId;
    await runtime.bringTargetAppToForeground();
    native.captureState.mockResolvedValueOnce({
      displayId: 0,
      packageName: app.packageName,
      width: 360,
      height: 640,
      uiTree: [],
      capturedAt: 2,
    });
    events.emit('onPhoneControlCapsuleAction', { action: 'user_done' });
    await jest.advanceTimersByTimeAsync(0);
    expect(native.bringAppToForeground).toHaveBeenLastCalledWith(ownPackageName);
    expect(native.createVirtualDisplay).toHaveBeenCalledTimes(1);
    expect(native.captureState).toHaveBeenLastCalledWith(0, false);
    await jest.advanceTimersByTimeAsync(1500);
    expect(native.captureState.mock.calls.filter(([id]) => id === 0)).toEqual([
      [0, false],
      [0, false],
    ]);
    expect(native.captureState.mock.invocationCallOrder[2]).toBeLessThan(
      native.createVirtualDisplay.mock.invocationCallOrder[1]!,
    );
    expect(native.launchApp).toHaveBeenLastCalledWith(app.packageName, 8);
    expect(runtime.getSnapshot()).toMatchObject({ status: 'running', taskId, displayId: 8 });
    task.complete();
    await expect(result).resolves.toMatchObject({ status: 'completed' });
  } finally {
    await runtime.stopTask();
    jest.useRealTimers();
  }
});

test.each(['pinned', 'rejected', 'create failed'] as const)(
  'user_done leaves a recoverable conflict on %s and the same task can continue on the main screen',
  async (failure) => {
    jest.useFakeTimers();
    const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
    const { runtime, native, events } = task;
    try {
      const { result } = await task.start();
      const taskId = runtime.getSnapshot().taskId;
      await runtime.bringTargetAppToForeground();
      if (failure === 'pinned') native.bringAppToForeground.mockResolvedValueOnce(true);
      if (failure === 'rejected') native.launchApp.mockResolvedValueOnce(false);
      if (failure === 'create failed')
        native.createVirtualDisplay.mockRejectedValueOnce(new Error('offline'));
      events.emit('onPhoneControlCapsuleAction', { action: 'user_done' });
      await jest.advanceTimersByTimeAsync(1600);
      expect(runtime.getSnapshot()).toMatchObject({
        status: 'waiting_user',
        pauseReason: 'app_conflict',
        pipState: 'collapsed',
        taskId,
        pauseDetail: 'virtual_display_conflict',
      });
      expect(native.createVirtualDisplay).toHaveBeenCalledTimes(failure === 'pinned' ? 1 : 2);
      expect(native.launchApp).toHaveBeenCalledTimes(failure === 'rejected' ? 2 : 1);
      expect(native.performAction).not.toHaveBeenCalled();
      expect(task.decide).toHaveBeenCalledTimes(1);
      expect(native.setForegroundControl).not.toHaveBeenCalled();
      await expect(runtime.resumeOnMainScreen()).resolves.toBe(true);
      expect(native.setForegroundControl.mock.calls).toEqual([[true, false]]);
      expect(runtime.getSnapshot()).toMatchObject({
        status: 'running',
        mode: 'foreground_accessibility',
        displayId: 0,
        taskId,
        stepCount: 1,
      });
      expect(native.bringAppToForeground).toHaveBeenLastCalledWith(app.packageName);
      await runtime.pauseTask();
      await runtime.resumeTask();
      task.complete();
      await expect(result).resolves.toMatchObject({ status: 'completed' });
      expect(native.captureState).toHaveBeenLastCalledWith(0, true);
      expect(native.createVirtualDisplay).toHaveBeenCalledTimes(failure === 'pinned' ? 1 : 2);
    } finally {
      await runtime.stopTask();
      jest.useRealTimers();
    }
  },
);

test('a refused initial virtual launch needs explicit foreground consent and verified foreground touch', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  native.launchApp.mockResolvedValueOnce(false);
  const paused = Promise.withResolvers<void>();
  const unsubscribe = runtime.subscribe(() => {
    if (runtime.getSnapshot().pauseReason === 'app_conflict') paused.resolve();
  });
  const result = runtime.runTask(request, new AbortController().signal);
  await paused.promise;
  unsubscribe();
  expect(native.bringAppToForeground).not.toHaveBeenCalled();
  native.getSelfCheck.mockResolvedValueOnce({ ...available, canDispatchTouch: false });
  await expect(runtime.resumeOnMainScreen()).resolves.toBe(false);
  expect(native.bringAppToForeground).not.toHaveBeenCalled();
  await expect(runtime.resumeOnMainScreen()).resolves.toBe(true);
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
  task.complete();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
  expect(native.captureState).toHaveBeenLastCalledWith(0, true);
});

test('an unanswered confirmation stops the task and releases both leases', async () => {
  jest.useFakeTimers();
  const task = setup({
    confirmationTimeoutMs: 75,
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
  });
  const { runtime, native } = task;
  try {
    task.decide.mockResolvedValueOnce({
      type: 'action',
      action: { type: 'tap', x: 20, y: 30 },
      description: 'Send the note',
    });
    const result = runtime.runTask(request, new AbortController().signal);
    runtime.setPipState('closed');
    await jest.advanceTimersByTimeAsync(74);
    const id = runtime.getSnapshot().pendingConfirmation?.id;
    expect(id).toBeDefined();
    await jest.advanceTimersByTimeAsync(1);
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'stopped',
      pauseReason: 'confirmation_timeout',
      pipState: 'collapsed',
      pendingConfirmation: null,
      displayId: null,
    });
    await runtime.respondToConfirmation(id!, true);
    await expect(result).resolves.toMatchObject({
      status: 'stopped',
      summary: 'confirmation_timeout',
    });
    expect(native.performAction).not.toHaveBeenCalled();
    expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
    expect(native.hideCapsule).toHaveBeenCalledTimes(1);
    expect(task.keepAliveRelease).toHaveBeenCalledTimes(1);
    expect(task.screenAwakeRelease).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.stopTask();
    jest.useRealTimers();
  }
});

test.each(['collapsed', 'expanded', 'closed'] as const)(
  'skips preview-only virtual-display JPEGs because native PhoneControlPreviewView renders directly (%s)',
  async (pipState) => {
    const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
    const { runtime, native } = task;
    let capturedAt = 0;
    native.captureState.mockImplementation(async (displayId, screenshot) => ({
      displayId,
      packageName: app.packageName,
      width: 360,
      height: 640,
      capturedAt: ++capturedAt,
      screenshotBase64: screenshot ? 'frame' + capturedAt : undefined,
      uiTree: [
        {
          index: 0,
          text: 'Notes',
          bounds: { left: 0, top: 0, right: 360, bottom: 640 },
          center: { x: 180, y: 320 },
          clickable: false,
          editable: false,
          scrollable: true,
        },
      ],
    }));
    task.decide.mockResolvedValueOnce({
      type: 'action',
      action: { type: 'wait', durationMs: 10 },
      description: 'Wait for the list',
    });
    const result = runtime.runTask(request, new AbortController().signal);
    runtime.setPipState(pipState);
    await task.entered;
    expect(native.captureState.mock.calls).toEqual([
      [8, true],
      [8, false],
    ]);
    expect(task.decide.mock.calls[1]?.[0].observation.screenshotBase64).toBeUndefined();
    task.complete();
    await expect(result).resolves.toMatchObject({ status: 'completed' });
  },
);

test('a failed lookup leaves the chat display live and the next request reads it without reopening the app', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native, decide } = task;
  const chat = { ...request, conversationId: 'notes-chat' };
  const signal = new AbortController().signal;
  decide.mockResolvedValueOnce({ type: 'error', summary: 'Note not found' });
  const initial = runtime.runTask(chat, signal);
  runtime.setPipState('expanded');
  await expect(initial).resolves.toMatchObject({ status: 'error' });
  expect(runtime.getSnapshot()).toMatchObject({
    status: 'error',
    displayId: 8,
    pipState: 'expanded',
  });
  expect(native.destroyVirtualDisplay).not.toHaveBeenCalled();
  expect(task.keepAliveRelease).toHaveBeenCalledTimes(1);
  expect(native.setAudioMuted).toHaveBeenLastCalledWith(app.packageName, false);

  runtime.setPipState('closed');
  const next = runtime.runTask({ ...chat, goal: 'Read the next note' }, signal);
  await task.entered;
  expect(runtime.getSnapshot()).toMatchObject({
    status: 'running',
    pipState: 'closed',
    displayId: 8,
  });
  expect(native.getVirtualDisplayStatus).toHaveBeenCalled();
  expect(native.launchApp).toHaveBeenCalledTimes(1);
  expect(native.createVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(decide.mock.calls[1]?.[0]).toMatchObject({
    recentSteps: [],
    observation: { displayId: 8 },
  });
  task.complete();
  await expect(next).resolves.toMatchObject({ status: 'completed' });
  runtime.setPipState('collapsed');
  expect(runtime.getSnapshot().displayId).toBe(8);
  await runtime.stopTask();
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(runtime.getSnapshot()).toMatchObject({ displayId: null, pipState: 'closed' });
  await runtime.dispose();
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
});

test('declining a non-payment action cancels input but keeps the chat display until explicitly closed', async () => {
  const { runtime, native, decide, keepAliveRelease } = setup({
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
  });
  decide.mockResolvedValue({
    type: 'action',
    action: { type: 'tap', x: 10, y: 20 },
    description: 'Publish',
  });
  const unsubscribe = runtime.subscribe(() => {
    const id = runtime.getSnapshot().pendingConfirmation?.id;
    if (id) void runtime.respondToConfirmation(id, 'deny');
  });
  const result = await runtime.runTask(
    { ...request, conversationId: 'notes' },
    new AbortController().signal,
  );
  unsubscribe();
  expect(result.status).toBe('action_denied');
  expect(runtime.getSnapshot()).toMatchObject({ displayId: 8, pendingConfirmation: null });
  expect(native.performAction).not.toHaveBeenCalled();
  expect(native.destroyVirtualDisplay).not.toHaveBeenCalled();
  expect(keepAliveRelease).toHaveBeenCalledTimes(1);
  await runtime.stopTask();
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
  await runtime.dispose();
});

test('a model failure on a follow-up leaves the verified display available for the next request', async () => {
  const { runtime, native, decide, prepareDecision } = setup({
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
  });
  const chat = { ...request, conversationId: 'notes' };
  const signal = new AbortController().signal;
  decide.mockResolvedValue({ type: 'error', summary: 'Not found' });
  await runtime.runTask(chat, signal);
  prepareDecision.mockRejectedValueOnce(new Error('model offline'));
  await expect(runtime.runTask(chat, signal)).resolves.toMatchObject({
    status: 'error',
    summary: 'model offline',
  });
  expect(runtime.getSnapshot().displayId).toBe(8);
  await runtime.runTask(chat, signal);
  expect(native.createVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(native.launchApp).toHaveBeenCalledTimes(1);
  expect(native.destroyVirtualDisplay).not.toHaveBeenCalled();
  await runtime.dispose();
});

test('finishing the companion animation leaves the expanded chat display in place', async () => {
  jest.useFakeTimers();
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  try {
    task.complete();
    const result = runtime.runTask(
      { ...request, conversationId: 'notes' },
      new AbortController().signal,
    );
    runtime.setPipState('expanded');
    await jest.advanceTimersByTimeAsync(10_000);
    await expect(result).resolves.toMatchObject({ status: 'completed' });
    expect(runtime.getSnapshot()).toMatchObject({
      capsuleState: 'hidden',
      pipState: 'expanded',
      displayId: 8,
    });
    expect(native.destroyVirtualDisplay).not.toHaveBeenCalled();
    expect(task.screenAwakeRelease).toHaveBeenCalledTimes(1);
    expect(task.keepAliveRelease).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
    jest.useRealTimers();
  }
});

test('recreates a missing screen before continuing in the same chat', async () => {
  const { runtime, native, decide } = setup({
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
  });
  const chat = { ...request, conversationId: 'notes' };
  const signal = new AbortController().signal;
  decide.mockResolvedValue({ type: 'error', summary: 'Not found' });
  await runtime.runTask(chat, signal);
  native.getVirtualDisplayStatus.mockResolvedValueOnce({
    displayId: -1,
    independentFocusSupported: false,
    imeIsolationSupported: false,
  });
  await runtime.runTask(chat, signal);
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(native.launchApp).toHaveBeenCalledTimes(2);
  expect(native.createVirtualDisplay).toHaveBeenCalledTimes(2);
  await runtime.dispose();
});

test('never attaches the previous chat display when Android cannot close it', async () => {
  const { runtime, native, decide } = setup({
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
  });
  const signal = new AbortController().signal;
  decide.mockResolvedValue({ type: 'error', summary: 'Not found' });
  await runtime.runTask({ ...request, conversationId: 'first' }, signal);
  native.destroyVirtualDisplay.mockRejectedValue(new Error('could not release'));
  const result = await runtime.runTask({ ...request, conversationId: 'other' }, signal);
  expect(result.status).toBe('error');
  expect(runtime.getSnapshot().displayId).toBeNull();
  expect(native.createVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(decide).toHaveBeenCalledTimes(1);
  await runtime.dispose();
});

test.each(['disable', 'block', 'lock', 'dispose', 'disconnect', 'change chat'] as const)(
  'releases an idle virtual screen on %s',
  async (reason) => {
    const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
    const { runtime, native, events } = task;
    task.decide.mockResolvedValue({ type: 'error', summary: 'Not found' });
    const signal = new AbortController().signal;
    await runtime.runTask({ ...request, conversationId: 'first' }, signal);
    expect(native.destroyVirtualDisplay).not.toHaveBeenCalled();
    if (reason === 'disable') task.disable();
    if (reason === 'block') task.block(app.packageName);
    if (reason === 'lock')
      events.emit('onWindowStateEvent', { displayId: 0, blockedReason: 'keyguard' });
    if (reason === 'dispose') await runtime.dispose();
    if (reason === 'disconnect') {
      native.getSelfCheck.mockResolvedValueOnce({
        ...available,
        helperConnected: false,
        helperStatus: 'disconnected',
      });
      await runtime.runSelfCheck();
    }
    if (reason === 'change chat') {
      await runtime.runTask({ ...request, conversationId: 'second' }, signal);
      expect(native.launchApp).toHaveBeenCalledTimes(2);
      expect(native.destroyVirtualDisplay.mock.invocationCallOrder[0]).toBeLessThan(
        native.createVirtualDisplay.mock.invocationCallOrder[1]!,
      );
    } else expect(runtime.getSnapshot().displayId).toBeNull();
    expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
    await runtime.dispose();
  },
);

test('supports direct manual control, audio mute toggle, and virtual Back key', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  const { result } = await task.start();
  expect(runtime.getSnapshot().audioMuted).toBe(true);

  await expect(runtime.beginManualControl()).resolves.toBe(true);
  expect(runtime.getSnapshot()).toMatchObject({ status: 'paused', manualControl: true });

  await expect(runtime.sendVirtualBackKey()).resolves.toBe(true);
  expect(native.sendKey).toHaveBeenCalledWith(8, 'back');

  await expect(runtime.toggleAudioMute()).resolves.toBe(true);
  expect(runtime.getSnapshot().audioMuted).toBe(false);
  expect(native.setAudioMuted).toHaveBeenLastCalledWith(app.packageName, false);

  await runtime.endManualControl();
  expect(runtime.getSnapshot()).toMatchObject({ status: 'running', manualControl: false });

  task.complete();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
});

test('hands off to main screen non-destructively via moveTaskToMain and returns to the live virtual display on resume', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native } = task;
  native.moveTaskToMain.mockResolvedValueOnce(42);
  native.returnTaskToVirtual.mockResolvedValueOnce(true);

  const { result } = await task.start();
  expect(runtime.getSnapshot()).toMatchObject({
    mode: 'virtual_display',
    displayId: 8,
    audioMuted: true,
    handedOffToMain: false,
  });

  await expect(runtime.bringTargetAppToForeground()).resolves.toBe(true);
  expect(native.moveTaskToMain).toHaveBeenCalledWith(8);
  expect(native.destroyVirtualDisplay).not.toHaveBeenCalled();
  expect(native.setAudioMuted).toHaveBeenLastCalledWith(app.packageName, false);
  expect(runtime.getSnapshot()).toMatchObject({
    status: 'paused',
    mode: 'virtual_display',
    displayId: 8,
    handedOffToMain: true,
  });
  await expect(runtime.beginManualControl()).resolves.toBe(false);

  await expect(runtime.resumeTask()).resolves.toBe(true);
  expect(native.returnTaskToVirtual).toHaveBeenCalledWith(42, 8);
  expect(native.destroyVirtualDisplay).not.toHaveBeenCalled();
  expect(native.setAudioMuted).toHaveBeenLastCalledWith(app.packageName, true);
  expect(runtime.getSnapshot()).toMatchObject({
    status: 'running',
    mode: 'virtual_display',
    displayId: 8,
    handedOffToMain: false,
  });

  task.complete();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
});

test('stopping during a pending main-display probe cannot recreate or resume the background task', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native, events } = task;
  const { result } = await task.start();
  await runtime.bringTargetAppToForeground();
  const probing = Promise.withResolvers<void>();
  native.captureState.mockImplementationOnce(() => {
    probing.resolve();
    return new Promise(() => {});
  });
  events.emit('onPhoneControlCapsuleAction', { action: 'user_done' });
  await probing.promise;
  await runtime.stopTask();
  await expect(result).resolves.toMatchObject({ status: 'stopped' });
  expect(native.createVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(native.launchApp).toHaveBeenCalledTimes(1);
  expect(native.bringCherryToForeground).not.toHaveBeenCalled();
  expect(task.keepAliveRelease).toHaveBeenCalledTimes(1);
});

test('the overlay uses the shared Cherry avatar and falls back for non-vector artwork', () => {
  const idle = phoneAvatar(undefined, 'idle');
  expect(phoneAvatar('🍒', 'idle')).toBe(idle);
  expect(phoneAvatar('cherry-ip:whale:cobalt', 'idle')).not.toBe(idle);
  expect(phoneAvatar(undefined, 'thinking')).not.toBe(idle);
});

const companion: PhoneCompanionContext = {
  agentId: 'assistant',
  conversationId: 'chat',
  model: createUniqueModelId('chat', 'turn'),
  avatar: 'cherry-ip:whale:cobalt',
  dark: false,
  labels: {
    prompt: 'Speak',
    missingApp: 'Name an app',
    unavailable: 'Unavailable',
    failed: 'Failed',
    missingModel: 'Select model',
    speech: {
      title: 'Voice',
      subtitle: 'Cherry Studio',
      channelName: 'Voice',
      play: 'Play',
      pause: 'Pause',
      stop: 'Stop',
    },
  },
};

test.each([true, false])(
  'the opt-in avatar runs a spoken task once and respects background reading (%s)',
  async (readAloud) => {
    const task = setup({
      preferences: {
        'feature.phone_control.companion_enabled': true,
        'feature.voice.background_reading': readAloud,
        'feature.phone_control.mode': 'virtual_display',
      },
    });
    const { runtime, native, events } = task;
    runtime.setCompanionContext(companion);
    expect(native.updateCapsule).toHaveBeenLastCalledWith(
      expect.objectContaining({
        state: 'ball',
        avatar: phoneAvatar(companion.avatar, 'idle'),
        sleepingAvatar: phoneAvatar(companion.avatar, 'sleeping'),
      }),
    );
    events.emit('onPhoneVoiceCommand', { text: 'Open Notes' });
    await task.entered;
    events.emit('onPhoneVoiceCommand', { text: 'Open Notes again' });
    expect(runtime.getSnapshot()).toMatchObject({
      conversationId: 'chat',
      goal: 'Open Notes',
      targetPackageName: app.packageName,
    });
    expect(native.launchApp).toHaveBeenCalledTimes(1);
    expect(task.prepareDecision.mock.calls).toHaveLength(1);
    expect(native.updateCapsule).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'pill', avatar: phoneAvatar(companion.avatar, 'thinking') }),
    );
    task.complete();
    await new Promise(setImmediate);
    expect(native.updateCapsule).toHaveBeenLastCalledWith(
      expect.objectContaining({
        completed: true,
        avatar: phoneAvatar(companion.avatar, 'success'),
      }),
    );
    expect(task.speak).toHaveBeenCalledTimes(readAloud ? 1 : 0);
    expect(native.listInstalledApps).toHaveBeenCalledTimes(1);
    expect(runtime.getSnapshot().voiceResult).toBeNull();
    const open = jest.fn();
    runtime.subscribeOpenConversation(open);
    events.emit('onPhoneControlCapsuleAction', { action: 'open' });
    expect(open).toHaveBeenCalledWith('chat');
    expect(runtime.getSnapshot().voiceResult?.summary).toBe('Read-back confirmed the notes');
    runtime.setPipState('closed');
    expect(runtime.getSnapshot().voiceResult).toBeNull();
    await runtime.dispose();
    expect(events.listenerCount('onPhoneVoiceCommand')).toBe(0);
  },
);

test.each(['disabled', 'missing', 'ambiguous', 'blocked', 'cancelled', 'substring'])(
  'voice entry leaves apps untouched when %s',
  async (scenario) => {
    const task = setup({
      preferences: {
        'feature.phone_control.companion_enabled': scenario !== 'disabled',
        'feature.phone_control.mode': 'virtual_display',
      },
    });
    const { runtime, native, events } = task;
    runtime.setCompanionContext(companion);
    if (scenario === 'ambiguous')
      native.listInstalledApps.mockResolvedValue([app, { ...app, packageName: 'com.other.notes' }]);
    if (scenario === 'blocked') task.block(app.packageName);
    if (scenario === 'cancelled') task.disable();
    const text =
      scenario === 'missing'
        ? 'Read the page'
        : scenario === 'substring'
          ? 'Read footnotes'
          : 'Open Notes';
    events.emit('onPhoneVoiceCommand', { text });
    await new Promise(setImmediate);
    expect(native.launchApp).not.toHaveBeenCalled();
    expect(native.createVirtualDisplay).not.toHaveBeenCalled();
    expect(task.prepareDecision).not.toHaveBeenCalled();
    if (scenario === 'disabled') expect(native.updateCapsule).not.toHaveBeenCalled();
    await runtime.dispose();
  },
);

test.each([true, false])(
  'foreground protection follows execution even with capsule enabled = %s',
  async (enabled) => {
    const task = setup({
      preferences: { 'feature.phone_control.floating_capsule_enabled': enabled },
    });
    const { native, runtime, events } = task;
    const { result } = await task.start();
    expect(native.setForegroundControl.mock.calls).toEqual([[true, false]]);
    const captures = native.captureState.mock.calls.length;
    events.emit('onUserTouchInterrupt', { displayId: 0, reason: 'user_interrupt' });
    expect(runtime.getSnapshot()).toMatchObject({
      status: 'paused',
      pauseReason: 'user_interrupt',
    });
    expect(native.setForegroundControl).toHaveBeenLastCalledWith(false, false);
    expect(native.performAction).not.toHaveBeenCalled();
    if (enabled) {
      await new Promise(setImmediate);
      expect(native.updateCapsule).toHaveBeenLastCalledWith(
        expect.objectContaining({ state: 'card', resumeOnTap: true, confirming: false }),
      );
      events.emit('onPhoneControlCapsuleAction', { action: 'user_done' });
    } else await runtime.resumeTask();
    task.complete();
    await expect(result).resolves.toMatchObject({ status: 'completed' });
    expect(native.captureState.mock.calls.length).toBeGreaterThan(captures);
    expect(native.captureState).toHaveBeenLastCalledWith(0, true);
    // The interrupted decision is discarded. A pixel-only result still needs verification.
    expect(task.decide.mock.calls.map(([input]) => input.isVerifying)).toEqual([
      false,
      false,
      true,
    ]);
    expect(native.setForegroundControl.mock.calls).toEqual([
      [true, false],
      [false, false],
      [true, false],
      [false, true],
    ]);
  },
);

test('pauses instead of acting when the foreground overlay cannot be enabled', async () => {
  const task = setup();
  task.native.setForegroundControl.mockRejectedValueOnce(new Error('accessibility unavailable'));
  const result = task.runtime.runTask(request, new AbortController().signal);
  await new Promise(setImmediate);
  expect(task.runtime.getSnapshot()).toMatchObject({
    status: 'waiting_user',
    pauseReason: 'app_conflict',
  });
  expect(task.native.performAction).not.toHaveBeenCalled();
  expect(task.decide).not.toHaveBeenCalled();
  await task.runtime.stopTask();
  await expect(result).resolves.toMatchObject({ status: 'stopped' });
});

test('never puts the foreground shield over a background task', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { result } = await task.start();
  expect(task.runtime.getSnapshot().displayId).toBe(8);
  task.complete();
  await result;
  expect(task.native.setForegroundControl).not.toHaveBeenCalled();
});

test('screen lock removes foreground protection while waiting for the model', async () => {
  const task = setup();
  const { result } = await task.start();
  task.events.emit('onWindowStateEvent', { displayId: 0, blockedReason: 'keyguard' });
  await expect(result).resolves.toMatchObject({ status: 'stopped' });
  expect(task.native.setForegroundControl.mock.calls).toEqual([
    [true, false],
    [false, false],
  ]);
});

test('a foreground capsule tap pauses in place and a single hand-back continues', async () => {
  const task = setup();
  const { result } = await task.start();
  task.events.emit('onPhoneControlCapsuleAction', { action: 'pause' });
  expect(task.runtime.getSnapshot()).toMatchObject({ status: 'paused', pauseReason: 'manual' });
  expect(task.native.bringCherryToForeground).not.toHaveBeenCalled();
  task.events.emit('onPhoneControlCapsuleAction', { action: 'user_done' });
  task.complete();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
});

test('discards an in-flight native tree-first capture if app access changes', async () => {
  const { native } = setup();
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof native.captureState>>>();
  const captureForDecision = jest.fn(() => pending.promise);
  const driver = new PhoneControlDriver({ ...native, captureForDecision });
  const result = driver.captureForDecision(0);
  await new Promise(setImmediate);
  await driver.setBlockedPackages([app.packageName]);
  pending.resolve(await native.captureState(0, false));
  expect(captureForDecision).toHaveBeenCalledWith(0);
  await expect(result).resolves.toBeNull();
});

test('resolves a unique local label once and keeps its display on an ambiguous follow-up', async () => {
  const { runtime, native, decide } = setup({
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
  });
  const named = {
    ...request,
    targetPackageName: undefined,
    appName: 'notes',
    conversationId: 'notes',
  };
  const signal = new AbortController().signal;
  decide.mockResolvedValue({ type: 'error', summary: 'Not found' });
  await runtime.runTask(named, signal);
  expect(native.listInstalledApps).toHaveBeenCalledTimes(1);
  expect(native.launchApp).toHaveBeenCalledWith(app.packageName, 8);
  for (const invalid of [
    { ...named, appName: undefined },
    { ...named, appName: undefined, targetPackageName: 'missing' },
  ]) {
    await expect(runtime.runTask(invalid, signal)).resolves.toMatchObject({
      status: 'error',
      steps: [],
    });
  }
  native.listInstalledApps.mockResolvedValueOnce([app, { ...app, packageName: 'other' }]);
  await expect(runtime.runTask(named, signal)).resolves.toMatchObject({
    status: 'error',
    steps: [],
  });
  expect(runtime.getSnapshot().displayId).toBe(8);
  expect(native.destroyVirtualDisplay).not.toHaveBeenCalled();
  await runtime.dispose();
});
