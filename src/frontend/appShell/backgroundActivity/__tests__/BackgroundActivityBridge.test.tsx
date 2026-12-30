import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { BackgroundExecutionStatus } from '@/shared/contracts/backgroundExecution';

import { BackgroundActivityBridge } from '../BackgroundActivityBridge';

let mockStatus: BackgroundExecutionStatus;
const allEnabled = { enabled: true, completion: true, decisions: true, failure: true };
let mockNotifications = allEnabled;
const mockShow = jest.fn();
const mockConfirm = jest.fn();
const mockSeen = jest.fn(async () => {});
const mockPush = jest.fn();
const mockCheck = jest.fn(async () => ({ status: 'granted' }));

jest.mock('expo-notifications', () => ({ getPermissionsAsync: () => mockCheck() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@cherrystudio/ui/shell', () => ({
  useAlert: () => ({ alert: { confirm: mockConfirm } }),
  useToast: () => ({ toast: { show: mockShow } }),
}));
jest.mock('@/frontend/data/hooks', () => ({
  useMultiplePreferences: () => [mockNotifications],
  usePreference: (key: string) => [key.endsWith('seen') ? false : null, mockSeen],
  useBackgroundExecutionStatus: () => mockStatus,
}));
jest.mock('@/frontend/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/utils/appLifecycle', () => ({
  getAppState: () => 'active',
  observeAppLifecycle: () => ({ remove: jest.fn() }),
}));
jest.mock('../useBackgroundActivityNavigation', () => ({
  useBackgroundActivityNavigation: jest.fn(),
}));
jest.mock('../foregroundActivityAttention', () => ({
  subscribeForegroundActivityAttention: () => () => {},
}));

const original = Platform.OS;
let renderer: ReactTestRenderer | undefined;
async function status(next: BackgroundExecutionStatus) {
  mockStatus = next;
  await act(async () => {
    if (renderer) renderer.update(<BackgroundActivityBridge />);
    else renderer = create(<BackgroundActivityBridge />);
  });
}
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  Platform.OS = original;
  mockNotifications = allEnabled;
  jest.clearAllMocks();
});
test('Android waits through active and limited runs, cancels a late check and offers settings once without a modal', async () => {
  Platform.OS = 'android';
  await status('idle');
  await status('active');
  await status('limited');
  expect(mockCheck).not.toHaveBeenCalled();
  let grant!: () => void;
  mockCheck.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = () => resolve({ status: 'granted' });
      }),
  );
  await status('idle');
  await status('active');
  await act(async () => grant());
  expect(mockShow).not.toHaveBeenCalled();
  expect(mockSeen).not.toHaveBeenCalled();
  await status('idle');
  expect(mockConfirm).not.toHaveBeenCalled();
  expect(mockSeen).toHaveBeenCalledWith(true);
  expect(mockPush).not.toHaveBeenCalled();
  mockShow.mock.calls[0][0].actions[0].onPress();
  expect(mockPush).toHaveBeenCalledWith('/settings/notifications');
  await status('active');
  await status('idle');
  expect(mockShow).toHaveBeenCalledTimes(1);
});
test('iOS background audio still requires explicit consent', async () => {
  Platform.OS = 'ios';
  await status('active');
  expect(mockConfirm).toHaveBeenCalledTimes(1);
  expect(mockSeen).toHaveBeenCalledWith(false, { optimistic: false });
  expect(mockSeen).not.toHaveBeenCalledWith(true, { optimistic: false });
  await mockConfirm.mock.calls[0][0].onConfirm();
  expect(mockSeen).toHaveBeenCalledWith(true, { optimistic: false });
});

test('notification permission does not block the separate audio choice when notifications are off', async () => {
  Platform.OS = 'ios';
  mockNotifications = { ...allEnabled, enabled: false };
  await status('limited');
  expect(mockCheck).not.toHaveBeenCalled();
  expect(mockConfirm).toHaveBeenCalledTimes(1);
  expect(mockSeen).toHaveBeenCalledWith(false, { optimistic: false });
});

test('iOS stops waiting for permission when the last reply category is disabled', async () => {
  Platform.OS = 'ios';
  mockNotifications = { enabled: true, completion: false, decisions: true, failure: false };
  mockCheck.mockResolvedValueOnce({ status: 'undetermined' });
  await status('limited');
  expect(mockConfirm).not.toHaveBeenCalled();

  mockNotifications = { ...mockNotifications, decisions: false };
  await status('limited');
  expect(mockCheck).toHaveBeenCalledTimes(1);
  expect(mockConfirm).toHaveBeenCalledTimes(1);
  expect(mockSeen).toHaveBeenCalledWith(false, { optimistic: false });
});

test('disabling Android background protection cancels pending battery guidance', async () => {
  Platform.OS = 'android';
  await status('active');
  await status('disabled');
  await status('idle');
  expect(mockShow).not.toHaveBeenCalled();
  expect(mockCheck).not.toHaveBeenCalled();
});
