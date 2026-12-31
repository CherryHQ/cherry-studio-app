import type { PropsWithChildren } from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceProvider } from '@/frontend/data/PreferenceProvider';
import type { PreferenceClient, PreferenceKeyType } from '@/shared/data/preference';

import { NotificationSettingsScreen } from '..';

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
jest.mock('@/frontend/components/SettingsScrollPage', () => ({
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
const saved = new Map<PreferenceKeyType, boolean>();
const listeners = new Map<PreferenceKeyType, Set<() => void>>();
const setPreference = jest.fn<Promise<void>, Parameters<PreferenceClient['set']>>();
const preference: PreferenceClient = {
  getCachedValue: ((key: PreferenceKeyType) =>
    saved.get(key)) as PreferenceClient['getCachedValue'],
  getMultipleCached: jest.fn(),
  set: setPreference,
  setMultiple: jest.fn(),
  subscribeChange: (key) => (listener) => {
    const current = listeners.get(key) ?? new Set<() => void>();
    listeners.set(key, current);
    current.add(listener);
    return () => current.delete(listener);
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

function setNotificationsEnabled(enabled: boolean) {
  renderer.root
    .findByProps({ label: 'settings.notifications.enabled' })
    .props.onValueChange(enabled);
}

beforeEach(() => {
  saved.clear();
  listeners.clear();
  jest.clearAllMocks();
  setPreference.mockImplementation(async (key, value) => {
    saved.set(key, value as boolean);
    for (const listener of listeners.get(key) ?? []) listener();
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
  act(() => setNotificationsEnabled(true));
  expect(setPreference).toHaveBeenCalledWith('chat.notifications.enabled', true, {
    optimistic: false,
  });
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
  await act(async () => setNotificationsEnabled(true));
  expect(setPreference).toHaveBeenCalledTimes(1);
  expect(setPreference).toHaveBeenCalledWith('chat.notifications.enabled', true, {
    optimistic: false,
  });
  expect(mockRecordPermission).not.toHaveBeenCalled();
  expect(mockShowToast).toHaveBeenCalledWith({
    label: 'settings.notifications.completion.permissionFailed',
    variant: 'danger',
  });
});

test('skips the prompt when disabling notifications or when saving fails', async () => {
  render('android', 35);
  await act(async () => setNotificationsEnabled(false));
  expect(setPreference).toHaveBeenCalledWith('chat.notifications.enabled', false, {
    optimistic: false,
  });
  expect(mockShowToast).not.toHaveBeenCalled();
  setPreference.mockRejectedValueOnce(new Error('Write failed'));
  await act(async () => setNotificationsEnabled(true));
  expect(mockRequestNotificationPermission).not.toHaveBeenCalled();
  expect(mockShowToast).toHaveBeenCalledWith({
    label: 'settings.notifications.saveFailed',
    variant: 'danger',
  });
});

test.each([
  ['ios', '18.7'],
  ['web', 26],
] as const)('hides the switch on %s %s', (os, version) => {
  render(os, version);
  expect(continuedProcessingSwitches()).toHaveLength(0);
  expect(listeners.has(preferenceKey)).toBe(false);
  if (os === 'ios') {
    expect(
      renderer.root.findByProps({ label: 'settings.notifications.liveActivity.title' }).props
        .description,
    ).toBeUndefined();
  }
});

test.each(['26.0', '27.1'])('shows the switch and persists changes on iOS %s', async (version) => {
  render('ios', version);
  expect(continuedProcessingSwitches()).toHaveLength(1);
  expect(
    renderer.root.findByProps({ label: 'settings.notifications.liveActivity.title' }).props
      .description,
  ).toBe('settings.notifications.liveActivity.description');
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

test('preserves muted task categories and iOS execution choices while toggling notifications', async () => {
  saved.set('app.background_audio.consent', true);
  saved.set('chat.completion_notifications.enabled', false);
  render('ios', '26.0');
  const sound = { label: 'settings.notifications.sound' };
  const audio = { label: 'backgroundRun.ios.audio' };
  await act(async () => renderer.root.findByProps(sound).props.onValueChange(false));
  await act(async () => setNotificationsEnabled(false));
  expect(renderer.root.findAllByProps(sound)).toHaveLength(0);
  expect(continuedProcessingSwitches()[0]!.props.value).toBe(true);
  expect(renderer.root.findByProps(audio).props.value).toBe(true);
  await act(async () => renderer.root.findByProps(audio).props.onValueChange(false));
  expect(setPreference).toHaveBeenLastCalledWith('app.background_audio.consent', false, {
    optimistic: false,
  });
  expect(mockRequestNotificationPermission).not.toHaveBeenCalled();
  mockRequestNotificationPermission.mockResolvedValueOnce({ granted: true });
  await act(async () => setNotificationsEnabled(true));
  expect(renderer.root.findByProps(sound).props.value).toBe(false);
  expect(
    renderer.root.findByProps({ label: 'settings.notifications.completion.title' }).props.value,
  ).toBe(false);
  expect(renderer.root.findByProps({ label: 'settings.notifications.decisions' }).props.value).toBe(
    true,
  );
  expect(renderer.root.findByProps({ label: 'settings.notifications.failure' }).props.value).toBe(
    true,
  );
  expect(renderer.root.findByProps(audio).props.value).toBe(false);
  expect(saved.has(preferenceKey)).toBe(false);
});

test('Android exposes independent service protection and never shows the iOS audio switch', async () => {
  render('android', 36);
  expect(renderer.root.findAllByProps({ label: 'backgroundRun.ios.audio' })).toHaveLength(0);
  const row = continuedProcessingSwitches()[0]!;
  await act(async () => row.props.onValueChange(false));
  expect(setPreference).toHaveBeenCalledWith('app.android_background_service.enabled', false, {
    optimistic: false,
  });
  expect(renderer.root.findByProps({ label: 'settings.notifications.enabled' }).props.value).toBe(
    true,
  );
  expect(mockRequestNotificationPermission).not.toHaveBeenCalled();
});

test.each([
  [preferenceKey, titleKey, 'backgroundRun.saveFailed'],
  [
    'chat.decision_notifications.enabled',
    'settings.notifications.decisions',
    'settings.notifications.saveFailed',
  ],
] as const)('leaves %s unchanged on a failed write', async (key, label, failure) => {
  saved.set(key, true);
  render('ios', '26.0');
  const row = renderer.root.findByProps({ label });
  const write = Promise.withResolvers<void>();
  setPreference.mockReturnValueOnce(write.promise);

  act(() => row.props.onValueChange(false));
  expect(setPreference).toHaveBeenLastCalledWith(key, false, { optimistic: false });
  expect(row.props.value).toBe(true);
  expect(mockShowToast).not.toHaveBeenCalled();

  await act(async () => write.reject(new Error('Write failed')));
  expect(saved.get(key)).toBe(true);
  expect(row.props.value).toBe(true);
  expect(mockShowToast).toHaveBeenCalledWith({
    label: failure,
    variant: 'danger',
  });
});
