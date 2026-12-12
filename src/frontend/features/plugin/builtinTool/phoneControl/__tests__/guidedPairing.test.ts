import { PermissionsAndroid, Platform } from 'react-native';

import { getPairingPhase, openGuidedPairingSettings, pairingErrorKey } from '../guidedPairing';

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
const stopGuidedPairing = jest.fn(async () => {});
const phone = { startGuidedPairing, stopGuidedPairing, openWirelessDebuggingSettings };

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

test('stops discovery and releases pairing protection if Settings cannot open', async () => {
  openWirelessDebuggingSettings.mockResolvedValueOnce(false);
  await expect(openGuidedPairingSettings(phone, current)).resolves.toMatchObject({ opened: false });
  expect(stopGuidedPairing).toHaveBeenCalledTimes(1);

  openWirelessDebuggingSettings.mockRejectedValueOnce(new Error('Settings unavailable'));
  await expect(openGuidedPairingSettings(phone, current)).rejects.toThrow('Settings unavailable');
  expect(stopGuidedPairing).toHaveBeenCalledTimes(2);
});

test('shows connection immediately, then honors a later observed disconnect', () => {
  const status = { phase: 'connected', updatedAt: 2 } as const;
  const offline = { helperStatus: 'disconnected', helperConnected: false } as const;
  expect(getPairingPhase(status, { ...offline, checkedAt: 1 })).toBe('connected');
  expect(getPairingPhase(status, { ...offline, checkedAt: 3 })).toBe('idle');
  expect(
    getPairingPhase(null, { helperStatus: 'connected', helperConnected: true, checkedAt: 4 }),
  ).toBe('connected');
});

test('a stale connected label cannot hide the pairing steps', () => {
  expect(
    getPairingPhase(null, { helperStatus: 'connected', helperConnected: false, checkedAt: 4 }),
  ).toBe('idle');
});

test.each([
  ['helper_attach_failed', 'phoneControl.setup.pairing.helperFailed'],
  ['helper_start_failed', 'phoneControl.setup.pairing.helperFailed'],
  ['pairing_unauthorized', 'phoneControl.setup.pairing.unauthorized'],
  ['unauthorized', 'phoneControl.setup.pairing.unauthorized'],
  ['notifications_unavailable', 'phoneControl.setup.pairing.notificationsUnavailable'],
  ['pairing_failed', 'phoneControl.guided.failed'],
  ['pairing_timeout', 'phoneControl.setup.pairing.timeout'],
  ['timeout', 'phoneControl.setup.pairing.timeout'],
  ['unexpected', 'phoneControl.setup.pairing.failed'],
])('selects recovery instructions for %s', (message, key) => {
  expect(pairingErrorKey(message)).toBe(key);
});
