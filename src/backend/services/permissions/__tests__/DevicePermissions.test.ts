import * as Calendar from 'expo-calendar';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as MediaLibrary from 'expo-media-library';
import * as Notifications from 'expo-notifications';
import { PermissionsAndroid, Platform } from 'react-native';

import type { DevicePermissionStatus, HealthDataType } from '@/shared/contracts';

import { DevicePermissions } from '../DevicePermissions';

jest.mock('expo-calendar', () => ({
  getCalendarPermissions: jest.fn(),
  getRemindersPermissions: jest.fn(),
  requestCalendarPermissions: jest.fn(),
  requestRemindersPermissions: jest.fn(),
}));
jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
}));
jest.mock('expo-image-picker', () => ({
  getCameraPermissionsAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
}));
jest.mock('expo-media-library', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
}));

const allowed = { granted: true, status: 'granted', canAskAgain: false };
const refused = { granted: false, status: 'denied', canAskAgain: false };
const unrequested = { granted: false, status: 'undetermined', canAskAgain: true };
const originalPlatform = Platform.OS;
const originalVersion = Platform.Version;

function nativeHealthStatuses(
  types: readonly HealthDataType[],
  state: DevicePermissionStatus['state'],
) {
  return Object.fromEntries(
    types.map((type) => [type, { state, canAskAgain: state === 'undetermined' }]),
  );
}

describe('DevicePermissions', () => {
  const health = {
    getAvailability: jest.fn(async (): Promise<'available' | 'unsupported'> => 'available'),
    getStatuses: jest.fn(async (types: readonly HealthDataType[]) =>
      nativeHealthStatuses(types, 'undetermined'),
    ),
    request: jest.fn(async (types: readonly HealthDataType[]) =>
      nativeHealthStatuses(types, 'requested'),
    ),
  };
  let service: DevicePermissions;

  beforeEach(() => {
    jest.resetAllMocks();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    jest.mocked(Calendar.getCalendarPermissions).mockResolvedValue(allowed as never);
    jest.mocked(Calendar.getRemindersPermissions).mockResolvedValue(allowed as never);
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(allowed as never);
    jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(true);
    jest.mocked(ImagePicker.getCameraPermissionsAsync).mockResolvedValue(allowed as never);
    jest.mocked(MediaLibrary.getPermissionsAsync).mockResolvedValue(allowed as never);
    health.getAvailability.mockResolvedValue('available');
    health.getStatuses.mockImplementation(async (types) =>
      nativeHealthStatuses(types, 'undetermined'),
    );
    health.request.mockImplementation(async (types) => {
      health.getStatuses.mockImplementation(async (queried) =>
        nativeHealthStatuses(queried, 'requested'),
      );
      return nativeHealthStatuses(types, 'requested');
    });
    service = new DevicePermissions(() => health);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform });
    Object.defineProperty(Platform, 'Version', { configurable: true, value: originalVersion });
  });

  describe('Android notification access', () => {
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;

    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      Object.defineProperty(Platform, 'Version', { configurable: true, value: 33 });
      jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
      jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('denied');
    });
    afterEach(() => jest.restoreAllMocks());

    test('older Android opens settings without requesting notification access', async () => {
      Object.defineProperty(Platform, 'Version', { configurable: true, value: 32 });
      await expect(service.requestAndroidNotificationAccess()).resolves.toBe(true);
      expect(PermissionsAndroid.check).not.toHaveBeenCalled();
      expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    });

    test('keeps previously granted notification access without a prompt', async () => {
      await expect(service.requestAndroidNotificationAccess()).resolves.toBe(true);
      expect(PermissionsAndroid.check).toHaveBeenCalledWith(permission);
      expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    });

    test('waits for other system prompts and reports a notification refusal', async () => {
      const finish = createDeferred();
      const previous = service.runWithSystemPrompt(() => finish.promise);
      jest.mocked(PermissionsAndroid.check).mockResolvedValueOnce(false);
      const access = service.requestAndroidNotificationAccess();
      await Promise.resolve();
      expect(PermissionsAndroid.check).not.toHaveBeenCalled();
      finish.resolve();
      await previous;
      await expect(access).resolves.toBe(false);
      expect(PermissionsAndroid.request).toHaveBeenCalledWith(permission);
    });

    test('dismissal during the permission check prevents the system prompt', async () => {
      const controller = new AbortController();
      jest.mocked(PermissionsAndroid.check).mockImplementationOnce(async () => {
        controller.abort();
        return false;
      });
      await expect(service.requestAndroidNotificationAccess(controller.signal)).rejects.toThrow();
      expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    });
  });

  test('deduplicates scopes and batches health status reads without requesting access', async () => {
    await service.getStatuses([
      'calendar.read',
      'calendar.read',
      'health.steps.read',
      'health.sleep.read',
    ]);
    expect(Calendar.getCalendarPermissions).toHaveBeenCalledTimes(1);
    expect(health.getStatuses).toHaveBeenCalledWith(['steps', 'sleep']);
    expect(health.request).not.toHaveBeenCalled();
  });

  test('keeps an iOS write-only calendar useful and allows requesting full access', async () => {
    jest
      .mocked(Calendar.getCalendarPermissions)
      .mockImplementation(async (writeOnly) => (writeOnly ? allowed : unrequested) as never);
    await expect(service.getStatuses(['calendar.read', 'calendar.write'])).resolves.toEqual({
      'calendar.read': { state: 'undetermined', canAskAgain: true },
      'calendar.write': { state: 'granted', canAskAgain: false },
    });
    await service.request(['calendar.read']);
    expect(Calendar.requestCalendarPermissions).toHaveBeenCalledWith(false);
  });

  test('does not offer another full-access prompt after an iOS calendar upgrade is refused', async () => {
    jest
      .mocked(Calendar.getCalendarPermissions)
      .mockImplementation(async (writeOnly) => (writeOnly ? allowed : unrequested) as never);
    jest.mocked(Calendar.requestCalendarPermissions).mockImplementation(async () => {
      jest
        .mocked(Calendar.getCalendarPermissions)
        .mockImplementation(async (writeOnly) => (writeOnly ? allowed : refused) as never);
      return refused as never;
    });

    await service.request(['calendar.read']);
    // The native requester persists the refusal, so recreating the adapter cannot re-enable it.
    service = new DevicePermissions(() => health);
    await expect(service.request(['calendar.read', 'calendar.write'])).resolves.toEqual({
      'calendar.read': { state: 'denied', canAskAgain: false },
      'calendar.write': { state: 'granted', canAskAgain: false },
    });
    expect(Calendar.requestCalendarPermissions).toHaveBeenCalledTimes(1);
  });

  test('reports a system prompt as presented only while it is open', async () => {
    const opened = createDeferred();
    const answer = createDeferred();
    const prompt = service.runWithSystemPrompt(async () => {
      opened.resolve();
      await answer.promise;
    });
    expect(service.isPresentingSystemPrompt()).toBe(false);
    await opened.promise;
    expect(service.isPresentingSystemPrompt()).toBe(true);
    answer.resolve();
    await prompt;
    expect(service.isPresentingSystemPrompt()).toBe(false);
  });

  test('holds the queue through cancellation of an open notification prompt and skips a cancelled download', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    Object.defineProperty(Platform, 'Version', { configurable: true, value: 28 });
    const opened = createDeferred();
    const answer = createDeferred();
    jest.mocked(Notifications.requestPermissionsAsync).mockImplementationOnce(async () => {
      opened.resolve();
      await answer.promise;
      return refused as never;
    });
    const storage = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
    const controller = new AbortController();
    const notification = service.requestNotificationPermission(controller.signal);
    await opened.promise;
    const cancelled = service.requestLegacyDownloadWriteAccess(controller.signal);
    const next = service.requestLegacyDownloadWriteAccess();
    controller.abort();
    await Promise.resolve();
    expect(service.isPresentingSystemPrompt()).toBe(true);
    expect(storage).not.toHaveBeenCalled();
    answer.resolve();
    await expect(notification).rejects.toThrow();
    await expect(cancelled).rejects.toThrow();
    await expect(next).resolves.toBe(true);
    expect(storage).toHaveBeenCalledTimes(1);
    expect(storage).toHaveBeenCalledWith('android.permission.WRITE_EXTERNAL_STORAGE');
    expect(service.isPresentingSystemPrompt()).toBe(false);
  });

  test('releases a failed native storage prompt and preserves the explicit notification response', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    Object.defineProperty(Platform, 'Version', { configurable: true, value: 28 });
    jest.spyOn(PermissionsAndroid, 'request').mockRejectedValueOnce(new Error('native failed'));
    jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce(refused as never);
    const storage = service.requestLegacyDownloadWriteAccess();
    const notification = service.requestNotificationPermission();
    await expect(storage).rejects.toThrow('native failed');
    await expect(notification).resolves.toEqual(refused);
    expect(service.isPresentingSystemPrompt()).toBe(false);
  });

  test.each([
    ['ios', 18],
    ['android', 29],
  ] as const)('never opens the legacy Downloads prompt on %s %i', async (os, version) => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
    Object.defineProperty(Platform, 'Version', { configurable: true, value: version });
    const storage = jest.spyOn(PermissionsAndroid, 'request');
    await service.requestLegacyDownloadWriteAccess();
    expect(storage).not.toHaveBeenCalled();
  });

  test.each(['denied', 'never_ask_again'] as const)(
    'reports a %s legacy download grant as unavailable',
    async (result) => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      Object.defineProperty(Platform, 'Version', { configurable: true, value: 28 });
      jest.spyOn(PermissionsAndroid, 'request').mockResolvedValueOnce(result);
      await expect(service.requestLegacyDownloadWriteAccess()).resolves.toBe(false);
    },
  );

  test('skips a cancelled queued prompt and lets later requests proceed', async () => {
    const started = createDeferred();
    const finishCamera = createDeferred();
    jest.mocked(ImagePicker.getCameraPermissionsAsync).mockResolvedValue(unrequested as never);
    jest.mocked(Calendar.getCalendarPermissions).mockResolvedValue(unrequested as never);
    jest.mocked(MediaLibrary.getPermissionsAsync).mockResolvedValue(unrequested as never);
    jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockImplementation(async () => {
      started.resolve();
      await finishCamera.promise;
      return refused as never;
    });
    const first = service.request(['camera.read']);
    await started.promise;
    const controller = new AbortController();
    const cancelled = service.request(['calendar.read'], controller.signal);
    const cancelledResult = expect(cancelled).rejects.toThrow();
    const last = service.request(['photos.write']);
    controller.abort();
    expect(MediaLibrary.requestPermissionsAsync).not.toHaveBeenCalled();

    finishCamera.resolve();
    await first;
    await cancelledResult;
    await last;
    expect(Calendar.requestCalendarPermissions).not.toHaveBeenCalled();
    expect(MediaLibrary.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  test('rechecks cancellation after a status lookup before opening a prompt', async () => {
    const controller = new AbortController();
    jest
      .mocked(ImagePicker.getCameraPermissionsAsync)
      .mockResolvedValueOnce(unrequested as never)
      .mockImplementationOnce(async () => {
        controller.abort();
        return unrequested as never;
      });

    await expect(service.request(['camera.read'], controller.signal)).rejects.toThrow();
    expect(ImagePicker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  });

  test('cancelling an open health sheet prevents subsequent prompts and retains serialization', async () => {
    const started = createDeferred();
    const finishHealth = createDeferred();
    const controller = new AbortController();
    jest.mocked(ImagePicker.getCameraPermissionsAsync).mockResolvedValue(unrequested as never);
    jest.mocked(MediaLibrary.getPermissionsAsync).mockResolvedValue(unrequested as never);
    health.request.mockImplementation(async () => {
      started.resolve();
      await finishHealth.promise;
      return nativeHealthStatuses(['steps'], 'requested');
    });
    const cancelled = service.request(['health.steps.read', 'camera.read'], controller.signal);
    const cancelledResult = expect(cancelled).rejects.toThrow();
    await started.promise;
    controller.abort();
    const next = service.request(['photos.write']);
    expect(MediaLibrary.requestPermissionsAsync).not.toHaveBeenCalled();

    finishHealth.resolve();
    await cancelledResult;
    await next;
    expect(ImagePicker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    expect(MediaLibrary.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  test('a stalled HealthKit dismissal stops this batch and releases the next request', async () => {
    jest.mocked(ImagePicker.getCameraPermissionsAsync).mockResolvedValue(unrequested as never);
    jest.mocked(MediaLibrary.getPermissionsAsync).mockResolvedValue(unrequested as never);
    const timeout = new Error('Health authorization sheet did not finish dismissing');
    health.request.mockRejectedValueOnce(timeout);
    const failed = service.request(['health.steps.read', 'camera.read']);
    const next = service.request(['photos.write']);

    await expect(failed).rejects.toBe(timeout);
    await next;
    expect(ImagePicker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    expect(MediaLibrary.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(service.isPresentingSystemPrompt()).toBe(false);
  });

  test('does not describe completed HealthKit inquiries as read grants', async () => {
    await expect(service.request(['health.steps.read'])).resolves.toEqual({
      'health.steps.read': { state: 'requested', canAskAgain: false },
    });
    expect(health.request).toHaveBeenCalledWith(['steps']);
  });

  test.each(['visionPrescription', 'userAnnotatedMedication', 'medicationDoseEvent'] as const)(
    'only reopens an already requested %s selection when explicitly requested',
    async (type) => {
      health.getStatuses.mockImplementation(async (types) =>
        nativeHealthStatuses(types, 'requested'),
      );
      await service.request([`health.${type}.read`]);
      expect(health.request).not.toHaveBeenCalled();
      await service.request([`health.${type}.read`, 'health.steps.read'], undefined, {
        reselectHealthRecords: true,
      });
      expect(health.request).toHaveBeenCalledTimes(1);
      expect(health.request).toHaveBeenCalledWith([type]);
    },
  );

  test('keeps a native selection ahead of ordinary permissions until it settles after cancellation', async () => {
    const started = createDeferred();
    const finishSelection = createDeferred();
    const controller = new AbortController();
    jest.mocked(ImagePicker.getCameraPermissionsAsync).mockResolvedValue(unrequested as never);
    health.request.mockImplementation(async (types) => {
      started.resolve();
      await finishSelection.promise;
      return nativeHealthStatuses(types, 'requested');
    });
    const selection = service.request(['health.steps.read'], controller.signal);
    const rejected = expect(selection).rejects.toThrow();
    await started.promise;
    controller.abort();
    const camera = service.request(['camera.read']);
    await Promise.resolve();
    expect(ImagePicker.getCameraPermissionsAsync).not.toHaveBeenCalled();

    finishSelection.resolve();
    await rejected;
    await camera;
    expect(ImagePicker.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  test('reports health as unsupported on Android without a native bridge', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    service = new DevicePermissions(() => null);
    await expect(service.getStatuses(['health.steps.read'])).resolves.toEqual({
      'health.steps.read': { state: 'unavailable', canAskAgain: false, reason: 'unsupported' },
    });
  });

  test('reports a device without HealthKit as unsupported', async () => {
    health.getAvailability.mockResolvedValue('unsupported');
    await expect(service.getStatuses(['health.steps.read'])).resolves.toEqual({
      'health.steps.read': { state: 'unavailable', canAskAgain: false, reason: 'unsupported' },
    });
    expect(health.getStatuses).not.toHaveBeenCalled();
  });

  test('a missing native module fails closed as a lookup error', async () => {
    service = new DevicePermissions(() => null);
    await expect(service.getStatuses(['health.steps.read'])).resolves.toEqual({
      'health.steps.read': { state: 'error', canAskAgain: false },
    });
  });

  test('lookup and request failures are not described as user denials', async () => {
    jest
      .mocked(Location.getForegroundPermissionsAsync)
      .mockRejectedValue(new Error('native failed'));
    await expect(service.getStatuses(['location.read'])).resolves.toEqual({
      'location.read': { state: 'error', canAskAgain: false },
    });
    jest
      .mocked(ImagePicker.getCameraPermissionsAsync)
      .mockResolvedValue({ ...refused, canAskAgain: true } as never);
    jest
      .mocked(ImagePicker.requestCameraPermissionsAsync)
      .mockRejectedValue(new Error('camera failed'));
    await expect(service.request(['camera.read'])).rejects.toThrow('camera failed');
  });

  test('reports location service shutdown separately from app authorization', async () => {
    jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(false);
    await expect(service.getStatuses(['location.read'])).resolves.toEqual({
      'location.read': { state: 'unavailable', canAskAgain: false, reason: 'service-disabled' },
    });
    await service.request(['location.read']);
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  test('requests only write access to save photos on Android 10 and earlier', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    Object.defineProperty(Platform, 'Version', { configurable: true, value: 29 });
    jest.mocked(MediaLibrary.getPermissionsAsync).mockResolvedValue(unrequested as never);
    jest.mocked(MediaLibrary.requestPermissionsAsync).mockImplementation(async () => {
      jest.mocked(MediaLibrary.getPermissionsAsync).mockResolvedValue(allowed as never);
      return allowed as never;
    });
    await expect(service.request(['photos.write'])).resolves.toEqual({
      'photos.write': { state: 'granted', canAskAgain: false },
    });
    expect(MediaLibrary.requestPermissionsAsync).toHaveBeenCalledWith(true, ['photo']);
    expect(MediaLibrary.getPermissionsAsync).not.toHaveBeenCalledWith(false, expect.anything());
  });

  test('does not request photo reading or storage permissions for the modern Android writer', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    Object.defineProperty(Platform, 'Version', { configurable: true, value: 30 });
    await expect(service.request(['photos.write'])).resolves.toEqual({
      'photos.write': { state: 'granted', canAskAgain: false },
    });
    expect(MediaLibrary.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(MediaLibrary.getPermissionsAsync).not.toHaveBeenCalled();
  });
});

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
