import { EventEmitter } from 'node:events';

import { raceAbort } from '@/backend/utils/raceAbort';
import type { PhoneControlSelfCheck } from '@/shared/contracts/phoneControl';
import {
  PreferenceDefaults,
  type PreferenceSchema,
} from '@/shared/data/preference/preferenceSchema';
import { createUniqueModelId } from '@/shared/data/types/model';

import {
  getPhoneControl,
  type PhoneControlNativeModule,
} from '../../../../../modules/phone-control';
import { PhoneControlDriver } from '../PhoneControlDriver';
import { PhoneControlRuntime } from '../PhoneControlRuntime';
import { PhoneOperatorAgent, type PhoneOperatorDecider } from '../PhoneOperatorAgent';

const app = { label: 'Notes', packageName: 'com.example.notes' };
const request = {
  goal: 'Read open notes',
  targetPackageName: app.packageName,
  model: { providerId: 'chat', modelId: 'turn' },
  maxSteps: 12,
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
  wirelessShellConnected: true,
  canCreateVirtualDisplay: true,
  canCaptureScreen: true,
  canDispatchTouch: true,
  independentFocusSupported: false,
  imeIsolationSupported: false,
  needsXiaomiSecuritySetting: false,
  needsOemShellSecuritySetting: false,
  recommendedMode: 'virtual_display',
  issues: [],
  checkedAt: 1,
};
type PreferenceKey = Extract<keyof PreferenceSchema, `feature.phone_control.${string}`>;
type Decision = Awaited<ReturnType<PhoneOperatorDecider>>;

function setup({
  preferences,
  selfCheck,
}: {
  preferences?: Partial<Pick<PreferenceSchema, PreferenceKey>>;
  selfCheck?: Partial<PhoneControlSelfCheck>;
} = {}) {
  const events = new EventEmitter();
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
    getSelfCheck: jest.fn(async () => ({ ...available, ...selfCheck })),
    openAppDetailsSettings: jest.fn(async () => true),
    openBatteryOptimizationSettings: jest.fn(async () => true),
    openOemBackgroundSettings: jest.fn(async () => true),
    openOemDeveloperSecuritySettings: jest.fn(async () => true),
    listInstalledApps: jest.fn(async () => [app]),
    launchApp: jest.fn<Promise<boolean>, [string, number]>(async () => true),
    captureState: jest.fn<
      ReturnType<PhoneControlNativeModule['captureState']>,
      Parameters<PhoneControlNativeModule['captureState']>
    >(async (displayId, includeScreenshot) => ({
      packageName: app.packageName,
      appLabel: app.label,
      displayId,
      width: 360,
      height: 640,
      uiTree: [],
      capturedAt: 1,
      screenshotBase64: includeScreenshot ? 'bm90ZXM=' : undefined,
    })),
    createVirtualDisplay: jest.fn(async () => ({
      displayId: 8,
      independentFocusSupported: true,
      imeIsolationSupported: true,
    })),
    destroyVirtualDisplay: jest.fn(async () => {}),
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
  const runtime = new PhoneControlRuntime({
    driver,
    operator: new PhoneOperatorAgent(driver, prepareDecision),
    preference: { get: async (key) => values[key] },
    keepAlive,
    screenAwake,
  });
  return {
    runtime,
    native,
    events,
    prepareDecision,
    keepAlive,
    screenAwake,
    keepAliveRelease,
    screenAwakeRelease,
    async start() {
      const result = runtime.runTask(request, new AbortController().signal);
      await entered.promise;
      return { result };
    },
    complete() {
      finish.resolve({ type: 'complete', summary: 'Read-back confirmed the notes' });
    },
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

test.each([
  [
    'the Android 12 shell is disconnected',
    { androidApiLevel: 31, wirelessShellConnected: false },
    'wireless_shell_disconnected',
  ],
  [
    'the device lacks secondary display support',
    { androidApiLevel: 31, canCreateVirtualDisplay: false },
    'virtual_display_unavailable',
  ],
] as const)('falls back to the foreground when %s', async (_scenario, selfCheck, reason) => {
  const task = setup({
    selfCheck,
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
  });
  const surfaces: unknown[] = [];
  const unsubscribe = task.runtime.subscribe(() => {
    const { mode, displayId, currentActionLabel } = task.runtime.getSnapshot();
    surfaces.push({ mode, displayId, currentActionLabel });
  });
  task.complete();
  const result = await task.runtime.runTask(request, new AbortController().signal);
  unsubscribe();

  expect(result).toMatchObject({ status: 'completed' });
  expect(surfaces).toContainEqual({
    mode: 'foreground_accessibility',
    displayId: 0,
    currentActionLabel: reason,
  });
  expect(task.native.createVirtualDisplay).not.toHaveBeenCalled();
  expect(task.native.launchApp).toHaveBeenCalledWith(app.packageName, 0);
  expect(task.native.captureState.mock.calls.every(([displayId]) => displayId === 0)).toBe(true);
});

test('falls back and cleans up when Android 12 virtual display creation fails', async () => {
  const task = setup({
    selfCheck: { androidApiLevel: 31 },
    preferences: { 'feature.phone_control.mode': 'virtual_display' },
  });
  task.native.createVirtualDisplay.mockRejectedValueOnce(new Error('Virtual display unavailable'));
  task.complete();
  await expect(task.runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
    status: 'completed',
  });
  expect(task.native.createVirtualDisplay).toHaveBeenCalledWith({ keepScreenAwake: true });
  expect(task.native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(task.native.launchApp).toHaveBeenCalledWith(app.packageName, 0);
});

test('waits for the user and resumes on the foreground display after losing the shell', async () => {
  const task = setup({ preferences: { 'feature.phone_control.mode': 'virtual_display' } });
  const { runtime, native, events } = task;
  const { result } = await task.start();
  const switched = Promise.withResolvers<void>();
  const unsubscribe = runtime.subscribe(() => {
    if (runtime.getSnapshot().displayId === 0) switched.resolve();
  });
  native.getSelfCheck.mockResolvedValueOnce({ ...available, wirelessShellConnected: false });
  native.captureState.mockResolvedValueOnce(null);
  events.emit('onWindowStateEvent', {
    displayId: 8,
    packageName: app.packageName,
    activityName: 'NewWindow',
  });

  await switched.promise;
  unsubscribe();
  expect(runtime.getSnapshot()).toMatchObject({
    mode: 'foreground_accessibility',
    status: 'waiting_user',
    pauseReason: 'shell_disconnected',
  });
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
  expect(native.captureState.mock.calls.every(([displayId]) => displayId === 8)).toBe(true);

  task.complete();
  await runtime.resumeTask();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
  expect(native.captureState).toHaveBeenLastCalledWith(0, true);
  expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
});

test.each([
  [createUniqueModelId('vision', 'preferred'), { providerId: 'vision', modelId: 'preferred' }],
  ['invalid-saved-model', undefined],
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
    expect(runtime.getSnapshot()).toMatchObject({
      status,
      displayId: null,
      capsuleState: 'hidden',
      latestScreenshotBase64: null,
    });
    expect(task.keepAliveRelease).toHaveBeenCalledTimes(1);
    expect(task.keepAliveRelease).toHaveBeenCalledWith(
      status === 'completed' ? 'completed' : undefined,
    );
    expect(task.screenAwakeRelease).toHaveBeenCalledTimes(1);
    expect(native.destroyVirtualDisplay).toHaveBeenCalledTimes(1);
    expect(native.hideCapsule).toHaveBeenCalledTimes(1);
    expect(events.eventNames()).toEqual([]);
    if (end === 'dispose') {
      await expect(runtime.runTask(request, new AbortController().signal)).resolves.toMatchObject({
        status: 'stopped',
      });
      expect(task.keepAlive.acquire).toHaveBeenCalledTimes(1);
    }
  },
);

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
  expect(runtime.getSnapshot().pipState).toBe('expanded');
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
    latestScreenshotBase64: null,
  });

  events.emit('onPhoneControlCapsuleAction', { action: 'user_done' });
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
