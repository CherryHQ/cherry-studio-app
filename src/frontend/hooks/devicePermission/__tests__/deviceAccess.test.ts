import { createDeviceAccess } from '../useDeviceAccess';

jest.mock('@/frontend/data', () => ({}));

function fixture() {
  const api = {
    getStatuses: jest
      .fn()
      .mockResolvedValue({ 'camera.read': { state: 'denied', canAskAgain: true } }),
    request: jest
      .fn()
      .mockResolvedValue({ 'camera.read': { state: 'granted', canAskAgain: false } }),
    openSystemSettings: jest.fn(),
    requestLocalNetworkAccess: jest.fn(),
    requestLegacyDownloadWriteAccess: jest.fn(),
    requestNotificationPermission: jest.fn(),
  };
  return { api, access: createDeviceAccess(api) };
}
test('returning to the scanner never repeats a denied prompt without explicit retry', async () => {
  const { api, access } = fixture();
  const signal = new AbortController().signal;
  await access.scanner(false, signal);
  expect(api.request).not.toHaveBeenCalled();
  expect(await access.scanner(true, signal)).toMatchObject({ state: 'granted' });
  expect(api.request).toHaveBeenCalledTimes(1);
  expect(api.requestLocalNetworkAccess.mock.invocationCallOrder[0]).toBeLessThan(
    api.getStatuses.mock.invocationCallOrder[0],
  );
});
test('blocked permissions require settings, never another system request', async () => {
  const { api, access } = fixture();
  api.getStatuses.mockResolvedValue({ 'camera.read': { state: 'denied', canAskAgain: false } });
  await expect(access.access('camera.read', 'explicit')).resolves.toMatchObject({
    action: 'settings',
  });
  expect(api.request).not.toHaveBeenCalled();
});
test('cancellation during local network preparation stops the next prompt', async () => {
  const { api, access } = fixture();
  const controller = new AbortController();
  api.requestLocalNetworkAccess.mockImplementation(() => controller.abort());
  await expect(access.scanner(true, controller.signal)).rejects.toThrow();
  expect(api.getStatuses).not.toHaveBeenCalled();
});
