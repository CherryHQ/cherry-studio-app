import { PermissionsAndroid, Platform } from 'react-native';

import { getPairingPhase, openGuidedPairingSettings } from '../guidedPairing';

jest.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 33 },
  PermissionsAndroid: {
    PERMISSIONS: { POST_NOTIFICATIONS: 'android.permission.POST_NOTIFICATIONS' },
    RESULTS: { GRANTED: 'granted' },
    check: jest.fn(),
    request: jest.fn(),
  },
}));

const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
const current = () => true;
const openWirelessDebuggingSettings = jest.fn(async () => true);
const startGuidedPairing = jest.fn(async () => true);
const phone = { startGuidedPairing, openWirelessDebuggingSettings };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(PermissionsAndroid.check).mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());

test('opens Android settings only after notification pairing has started', async () => {
  let posted = false;
  startGuidedPairing.mockImplementationOnce(async () => {
    await Promise.resolve();
    posted = true;
    return true;
  });
  openWirelessDebuggingSettings.mockImplementationOnce(async () => {
    expect(posted).toBe(true);
    return true;
  });
  await expect(openGuidedPairingSettings(phone, current)).resolves.toEqual({
    opened: true,
    needsManual: false,
  });
  expect(PermissionsAndroid.check).toHaveBeenCalledWith(permission);
  expect(PermissionsAndroid.request).not.toHaveBeenCalled();
});

test('denied notification access still starts discovery and leaves manual pairing available', async () => {
  jest.mocked(PermissionsAndroid.check).mockResolvedValue(false);
  jest.mocked(PermissionsAndroid.request).mockResolvedValue('denied');
  await expect(openGuidedPairingSettings(phone, current)).resolves.toEqual({
    opened: true,
    needsManual: true,
  });
  expect(PermissionsAndroid.request).toHaveBeenCalledWith(permission);
  expect(startGuidedPairing).toHaveBeenCalledTimes(1);
});

test('older Android opens settings without requesting notification access', async () => {
  jest.replaceProperty(Platform, 'Version', 32);
  await expect(
    openGuidedPairingSettings({ openWirelessDebuggingSettings }, current),
  ).resolves.toEqual({ opened: true, needsManual: true });
  expect(PermissionsAndroid.check).not.toHaveBeenCalled();
});

test('dismissing during a permission request does not launch pairing', async () => {
  let open = true;
  jest.mocked(PermissionsAndroid.check).mockResolvedValue(false);
  jest.mocked(PermissionsAndroid.request).mockImplementationOnce(async () => {
    open = false;
    return 'granted';
  });
  await openGuidedPairingSettings(phone, () => open);
  expect(startGuidedPairing).not.toHaveBeenCalled();
  expect(openWirelessDebuggingSettings).not.toHaveBeenCalled();
});

test('dismissing during pairing startup does not navigate away from Cherry', async () => {
  let open = true;
  startGuidedPairing.mockImplementationOnce(async () => {
    open = false;
    return true;
  });
  await openGuidedPairingSettings(phone, () => open);
  expect(openWirelessDebuggingSettings).not.toHaveBeenCalled();
});

test('shows connection immediately, then honors a later observed disconnect', () => {
  const status = { phase: 'connected', updatedAt: 2 } as const;
  expect(getPairingPhase(status, { helperStatus: 'disconnected', checkedAt: 1 })).toBe('connected');
  expect(getPairingPhase(status, { helperStatus: 'disconnected', checkedAt: 3 })).toBe('idle');
  expect(getPairingPhase(null, { helperStatus: 'connected', checkedAt: 4 })).toBe('connected');
});
