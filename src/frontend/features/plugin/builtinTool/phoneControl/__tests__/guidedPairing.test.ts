import { getPairingPhase, openGuidedPairingSettings, pairingErrorKey } from '../guidedPairing';

const requestNotifications = jest.fn(async () => true);
const current = () => true;
const openWirelessDebuggingSettings = jest.fn(async () => true);
const startGuidedPairing = jest.fn(async () => true);
const stopGuidedPairing = jest.fn(async () => {});
const phone = { startGuidedPairing, stopGuidedPairing, openWirelessDebuggingSettings };

beforeEach(() => {
  jest.clearAllMocks();
});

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
  await expect(openGuidedPairingSettings(phone, current, requestNotifications)).resolves.toEqual({
    opened: true,
    needsManual: false,
  });
  expect(requestNotifications).toHaveBeenCalledTimes(1);
});

test('denied notification access still starts discovery and leaves manual pairing available', async () => {
  requestNotifications.mockResolvedValueOnce(false);
  await expect(openGuidedPairingSettings(phone, current, requestNotifications)).resolves.toEqual({
    opened: true,
    needsManual: true,
  });
  expect(requestNotifications).toHaveBeenCalledTimes(1);
  expect(startGuidedPairing).toHaveBeenCalledTimes(1);
});

test('a failed notification permission check still allows manual pairing', async () => {
  requestNotifications.mockRejectedValueOnce(new Error('unavailable'));
  await expect(openGuidedPairingSettings(phone, current, requestNotifications)).resolves.toEqual({
    opened: true,
    needsManual: true,
  });
});

test('opens settings for manual pairing when guided discovery is unavailable', async () => {
  await expect(
    openGuidedPairingSettings({ openWirelessDebuggingSettings }, current, requestNotifications),
  ).resolves.toEqual({ opened: true, needsManual: true });
  expect(openWirelessDebuggingSettings).toHaveBeenCalledTimes(1);
});

test('dismissing during a permission request does not launch pairing', async () => {
  let open = true;
  requestNotifications.mockImplementationOnce(async () => {
    open = false;
    return true;
  });
  await openGuidedPairingSettings(phone, () => open, requestNotifications);
  expect(startGuidedPairing).not.toHaveBeenCalled();
  expect(openWirelessDebuggingSettings).not.toHaveBeenCalled();
});

test('dismissing during pairing startup does not navigate away from Cherry', async () => {
  let open = true;
  startGuidedPairing.mockImplementationOnce(async () => {
    open = false;
    return true;
  });
  await openGuidedPairingSettings(phone, () => open, requestNotifications);
  expect(openWirelessDebuggingSettings).not.toHaveBeenCalled();
});

test('stops discovery and releases pairing protection if Settings cannot open', async () => {
  openWirelessDebuggingSettings.mockResolvedValueOnce(false);
  await expect(
    openGuidedPairingSettings(phone, current, requestNotifications),
  ).resolves.toMatchObject({ opened: false });
  expect(stopGuidedPairing).toHaveBeenCalledTimes(1);

  openWirelessDebuggingSettings.mockRejectedValueOnce(new Error('Settings unavailable'));
  await expect(openGuidedPairingSettings(phone, current, requestNotifications)).rejects.toThrow(
    'Settings unavailable',
  );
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
  ['wifi_disconnected', 'phoneControl.setup.pairing.wifiDisconnected'],
  ['wireless_debugging_off', 'phoneControl.setup.pairing.wirelessDebuggingOff'],
  ['pairing_key_unreadable', 'phoneControl.setup.pairing.keyUnreadable'],
  ['pairing_timeout', 'phoneControl.setup.pairing.timeout'],
  ['timeout', 'phoneControl.setup.pairing.timeout'],
  ['unexpected', 'phoneControl.setup.pairing.failed'],
])('selects recovery instructions for %s', (message, key) => {
  expect(pairingErrorKey(message)).toBe(key);
});
