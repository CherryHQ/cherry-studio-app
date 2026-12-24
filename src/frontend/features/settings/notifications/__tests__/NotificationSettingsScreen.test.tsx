import type { PropsWithChildren } from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceProvider } from '@/frontend/data/PreferenceProvider';
import type { PreferenceClient, PreferenceKeyType } from '@/shared/data/preference';

import NotificationSettingsScreen from '../NotificationSettingsScreen';

const preferenceKey = 'app.ios_continued_processing.enabled';
const titleKey = 'settings.notifications.continuedProcessing.title';
const originalVersion = Object.getOwnPropertyDescriptor(Platform, 'Version')!;
const mockShowToast = jest.fn();
const mockRequestNotificationPermission = jest.fn();
const mockRecordPermission = jest.fn();

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    Section: Object.assign(
      (props: PropsWithChildren<{ footer?: string }>) => createElement('Section', props),
      {
        Item: () => null,
        SwitchItem: 'SwitchItem',
      },
    ),
    useToast: () => ({ toast: { show: mockShowToast } }),
  };
});
jest.mock('../../components/SettingsScrollPage', () => ({
  SettingsScrollPage: ({ children }: PropsWithChildren) => children,
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: (key: string) =>
    key === 'permissions'
      ? { requestNotificationPermission: mockRequestNotificationPermission }
      : { openSettings: jest.fn() },
}));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: jest.requireActual('@/frontend/data/hooks/usePreference').usePreference,
  useBackgroundExecutionStatus: () => 'idle',
  useNotificationSystemSettings: () => ({ settings: {}, recordPermission: mockRecordPermission }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

let renderer: ReactTestRenderer;
let saved: boolean | undefined;
const listeners = new Set<() => void>();
const setPreference = jest.fn<Promise<void>, Parameters<PreferenceClient['set']>>();
const preference: PreferenceClient = {
  getCachedValue: ((key: PreferenceKeyType) =>
    key === preferenceKey ? saved : undefined) as PreferenceClient['getCachedValue'],
  getMultipleCached: jest.fn(),
  set: setPreference,
  setMultiple: jest.fn(),
  subscribeChange: (key) => (listener) => {
    if (key !== preferenceKey) return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

function render(os: typeof Platform.OS, version: string | number) {
  jest.replaceProperty(Platform, 'OS', os);
  Object.defineProperty(Platform, 'Version', { configurable: true, value: version });
  act(() => {
    renderer = create(
      <PreferenceProvider preference={preference}>
        <NotificationSettingsScreen />
      </PreferenceProvider>,
    );
  });
}

function continuedProcessingSwitches() {
  return renderer.root
    .findAllByType('SwitchItem' as never)
    .filter((row) => row.props.label === titleKey);
}

function setCompletionEnabled(enabled: boolean) {
  renderer.root
    .findByProps({ label: 'settings.notifications.completion.title' })
    .props.onValueChange(enabled);
}

function sectionFooters() {
  return renderer.root.findAllByType('Section' as never).map((section) => section.props.footer);
}

beforeEach(() => {
  saved = undefined;
  jest.clearAllMocks();
  setPreference.mockImplementation(async (key, value) => {
    if (key !== preferenceKey) return;
    saved = value as boolean;
    for (const listener of listeners) listener();
  });
});

afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
  Object.defineProperty(Platform, 'Version', originalVersion);
});

test('saves before requesting notification permission and records the blocked system result', async () => {
  render('ios', '18.7');
  const write = Promise.withResolvers<void>();
  const blocked = { granted: false, canAskAgain: false };
  setPreference.mockReturnValueOnce(write.promise);
  mockRequestNotificationPermission.mockResolvedValueOnce(blocked);
  act(() => setCompletionEnabled(true));
  expect(setPreference).toHaveBeenCalledWith(
    'chat.completion_notifications.enabled',
    true,
    undefined,
  );
  expect(mockRequestNotificationPermission).not.toHaveBeenCalled();
  await act(async () => write.resolve());
  expect(mockRequestNotificationPermission).toHaveBeenCalledTimes(1);
  expect(mockRecordPermission).toHaveBeenCalledWith(blocked);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: 'settings.notifications.completion.permissionDenied',
    variant: 'warning',
  });
});

test('keeps the saved preference and previous system cache when the native request fails', async () => {
  render('android', 35);
  mockRequestNotificationPermission.mockRejectedValueOnce(new Error('Native failure'));
  await act(async () => setCompletionEnabled(true));
  expect(setPreference).toHaveBeenCalledTimes(1);
  expect(setPreference).toHaveBeenCalledWith(
    'chat.completion_notifications.enabled',
    true,
    undefined,
  );
  expect(mockRecordPermission).not.toHaveBeenCalled();
  expect(mockShowToast).toHaveBeenCalledWith({
    label: 'settings.notifications.completion.permissionFailed',
    variant: 'danger',
  });
});

test('skips the prompt when disabling notifications or when saving fails', async () => {
  render('android', 35);
  await act(async () => setCompletionEnabled(false));
  expect(setPreference).toHaveBeenCalledWith(
    'chat.completion_notifications.enabled',
    false,
    undefined,
  );
  expect(mockShowToast).not.toHaveBeenCalled();
  setPreference.mockRejectedValueOnce(new Error('Write failed'));
  await act(async () => setCompletionEnabled(true));
  expect(mockRequestNotificationPermission).not.toHaveBeenCalled();
  expect(mockShowToast).toHaveBeenCalledWith({
    label: 'settings.notifications.completion.saveFailed',
    variant: 'danger',
  });
});

test.each([
  ['ios', '18.7'],
  ['android', 36],
  ['web', 26],
] as const)('hides the switch on %s %s', (os, version) => {
  render(os, version);
  expect(continuedProcessingSwitches()).toHaveLength(0);
  expect(listeners.size).toBe(0);
  if (os === 'ios') {
    expect(sectionFooters()).toContain('settings.notifications.liveActivity.description');
    expect(sectionFooters()).not.toContain(
      'settings.notifications.liveActivity.descriptionWithContinuedProcessing',
    );
  }
});

test.each(['26.0', '27.1'])('shows the switch and persists changes on iOS %s', async (version) => {
  render('ios', version);
  expect(continuedProcessingSwitches()).toHaveLength(1);
  expect(sectionFooters()).toContain(
    'settings.notifications.liveActivity.descriptionWithContinuedProcessing',
  );
  expect(sectionFooters()).not.toContain('settings.notifications.liveActivity.description');
  const row = continuedProcessingSwitches()[0]!;
  expect(row.props.value).toBe(true);
  expect(row.props.accessibilityLabel).toBe(titleKey);
  expect(row.props.accessibilityHint).toBe(
    'settings.notifications.continuedProcessing.description',
  );

  await act(async () => row.props.onValueChange(false));
  expect(setPreference).toHaveBeenLastCalledWith(preferenceKey, false, { optimistic: false });
  expect(row.props.value).toBe(false);

  await act(async () => row.props.onValueChange(true));
  expect(setPreference).toHaveBeenLastCalledWith(preferenceKey, true, { optimistic: false });
  expect(row.props.value).toBe(true);
});

test('leaves the committed value visible and reports a failed write', async () => {
  saved = true;
  render('ios', '26.0');
  const row = continuedProcessingSwitches()[0]!;
  const write = Promise.withResolvers<void>();
  setPreference.mockReturnValueOnce(write.promise);

  act(() => row.props.onValueChange(false));
  expect(setPreference).toHaveBeenLastCalledWith(preferenceKey, false, { optimistic: false });
  expect(row.props.value).toBe(true);
  expect(mockShowToast).not.toHaveBeenCalled();

  await act(async () => write.reject(new Error('Write failed')));
  expect(saved).toBe(true);
  expect(row.props.value).toBe(true);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: 'backgroundRun.ios.saveFailed',
    variant: 'danger',
  });
});
