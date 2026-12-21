import { MarkdownText } from '@cherrystudio/ui/components';
import { Button, Dialog } from '@cherrystudio/ui/shell';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { BackHandler, Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  ApkUpdateRelease,
  AppUpdateDownload,
  AppUpdateRelease,
} from '@/shared/contracts/appUpdate';

import { AppUpdateDialog } from '../AppUpdateDialog';

const mockIdle = { status: 'idle' } as const;
let mockDownload: AppUpdateDownload = mockIdle;
const mockUpdate = {
  channel: 'apk',
  getDownload: () => mockDownload,
  subscribeDownload: () => () => {},
  releaseNotes: jest.fn(async () => 'Release notes'),
};
jest.mock('@/frontend/data/BackendProvider', () => ({ useBackendModule: () => mockUpdate }));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [0] }));
jest.mock('@/frontend/utils/openExternalUrl', () => ({ openExternalUrl: jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => (key.startsWith('common.copy') ? `translated ${key}` : key),
    i18n: { language: 'en-us' },
  }),
}));
jest.mock('@cherrystudio/ui/shell', () => ({
  Dialog: Object.assign(
    ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
    { Body: ({ children }: { children: ReactNode }) => children },
  ),
  Button: ({
    children,
  }: {
    children: ReactNode;
    disabled?: boolean;
    loading?: boolean;
    onPress?: () => void;
    testID?: string;
    variant?: string;
  }) => children,
  Spinner: () => null,
}));
jest.mock('@cherrystudio/ui/components', () => ({
  RecoveryNotice: ({ message, actions }: { message: string; actions: ReactNode }) => (
    <>
      {message}
      {actions}
    </>
  ),
  ProgressBar: jest.requireActual('@cherrystudio/ui/components').ProgressBar,
  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  MarkdownText: ({ markdown }: { markdown: string }) => markdown,
}));
const release: AppUpdateRelease = {
  channel: 'domestic-stores',
  store: 'honor',
  id: 'honor:20',
  currentVersion: '1.0.0',
  latestVersion: '2.0.0',
  notesSource: 'store',
  notes: 'Release notes',
};
const apkRelease: ApkUpdateRelease = {
  channel: 'apk',
  id: 'apk:2.0.0',
  currentVersion: '1.0.0',
  latestVersion: '2.0.0',
  notes: 'APK release notes',
  downloadUrl:
    'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v2.0.0/cherry-studio-2.0.0-android.apk',
  checksumUrl: 'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v2.0.0/SHA256SUMS',
};
const actions = {
  openBackupSettings: jest.fn(),
  cancel: jest.fn(),
  close: jest.fn(),
  install: jest.fn(),
  checkAndStart: jest.fn(),
  openBrowserDownload: jest.fn(async () => {}),
  start: jest.fn(),
};
let client: QueryClient;
let renderer: ReactTestRenderer;
const tree = (current: AppUpdateRelease | null, requiredVersion?: string) => (
  <QueryClientProvider client={client}>
    <AppUpdateDialog actions={actions} release={current} requiredVersion={requiredVersion} />
  </QueryClientProvider>
);
const rendered = () => JSON.stringify(renderer.toJSON());
beforeEach(() => {
  jest.clearAllMocks();
  actions.cancel.mockResolvedValue(undefined);
  mockDownload = mockIdle;
  mockUpdate.releaseNotes.mockResolvedValue('Release notes');
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  act(() => renderer.unmount());
  client.clear();
  jest.restoreAllMocks();
});

test.each(['android', 'ios'] as const)(
  'mandatory update on %s cannot be dismissed into the app',
  async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
    const required = '2.0.0';
    await act(async () => {
      renderer = create(tree(null, required));
    });
    expect(rendered()).toContain('appUpdate.overwriteInstallWarning');
    expect(rendered()).not.toContain('appUpdate.backupFirst');
    expect(rendered()).toContain('appUpdate.download');
    expect(rendered()).not.toContain('appUpdate.later');
    expect(rendered().includes('appUpdate.exit')).toBe(os === 'android');
    await act(async () => renderer.root.findByType(Dialog).props.onOpenChange(false));
    expect(exit).toHaveBeenCalledTimes(os === 'android' ? 1 : 0);
    expect(actions.close).not.toHaveBeenCalled();

    mockDownload = { status: 'downloading', release: apkRelease, receivedBytes: 5, totalBytes: 10 };
    await act(async () => renderer.update(tree(apkRelease, required)));
    expect(rendered()).not.toContain('appUpdate.downloadInBackground');
  },
);

test('a previous APK transfer is not offered by the startup prompt', async () => {
  mockDownload = { status: 'ready', release: apkRelease };
  await act(async () => {
    renderer = create(tree(null, '3.0.0'));
  });
  expect(rendered()).toContain('appUpdate.download');
  expect(rendered()).not.toContain('appUpdate.install');
});

test('an open update dialog requests and displays release notes', async () => {
  await act(async () => {
    renderer = create(tree(release));
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(mockUpdate.releaseNotes).toHaveBeenCalledWith(release, 'en-us');
  expect(rendered()).toContain('Release notes');
  expect(rendered()).toContain('appUpdate.currentVersion');
  expect(rendered()).toContain('appUpdate.overwriteInstallWarning');
  renderer.root.findByProps({ testID: 'app-update-backup' }).props.onPress();
  expect(actions.openBackupSettings).toHaveBeenCalledTimes(1);
  expect(rendered()).toContain('appUpdate.openStore');
  expect(renderer.root.findAllByType(MarkdownText)).toHaveLength(0);
});

test('the OPPO update dialog renders GitHub release notes as Markdown', async () => {
  const notes = '## Fixes\n\n- One';
  mockUpdate.releaseNotes.mockResolvedValue(notes);
  await act(async () => {
    renderer = create(
      tree({
        ...release,
        store: 'oppo',
        id: 'domestic-stores:oppo:apk:2.0.0',
        notes,
        notesSource: 'github',
      }),
    );
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(renderer.root.findByType(MarkdownText).props).toMatchObject({
    markdown: notes,
    selectionMenuLabels: {
      copy: 'translated common.copy',
      copyAsMarkdown: 'translated common.copyAsMarkdown',
      copyCell: 'translated common.copyCell',
      copyRow: 'translated common.copyRow',
    },
  });
});

test('reopening an update dialog shows cached notes without another request', async () => {
  await act(async () => {
    renderer = create(tree(release));
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(mockUpdate.releaseNotes).toHaveBeenCalledTimes(1);
  expect(rendered()).toContain('Release notes');
  act(() => renderer.update(tree(null)));
  act(() => renderer.update(tree(release)));
  expect(mockUpdate.releaseNotes).toHaveBeenCalledTimes(1);
  expect(rendered()).toContain('Release notes');
});

test('a reopened transfer shows its own release notes', async () => {
  mockDownload = {
    status: 'downloading',
    release: apkRelease,
    receivedBytes: 50,
    totalBytes: 100,
  };
  mockUpdate.releaseNotes.mockResolvedValue('APK release notes');
  await act(async () => {
    renderer = create(tree(null));
  });
  expect(mockUpdate.releaseNotes).not.toHaveBeenCalled();

  await act(async () => renderer.update(tree(release)));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(mockUpdate.releaseNotes).toHaveBeenCalledWith(apkRelease, 'en-us');
  expect(rendered()).toContain('APK release notes');
  expect(rendered()).toContain('appUpdate.downloadInBackground');
  expect(rendered()).not.toContain('appUpdate.backupFirst');
});

test.each([
  ['download', 'appUpdate.downloadFailed'],
  ['verification', 'appUpdate.verificationFailed'],
] as const)(
  '%s failure keeps retry primary and offers browser download as secondary',
  async (reason, messageKey) => {
    mockDownload = { status: 'failed', release: apkRelease, reason };
    await act(async () => {
      renderer = create(tree(apkRelease));
    });
    expect(rendered()).toContain(messageKey);
    const buttons = renderer.root.findAllByType(Button);
    expect(buttons.map((button) => button.props.testID)).toEqual([
      'app-update-backup',
      'app-update-retry',
      'app-update-browser-download',
      'app-update-later',
    ]);
    expect(buttons[0]?.props.variant).toBe('secondary');
    expect(buttons[1]?.props.variant).toBe('default');
    expect(buttons[2]?.props.variant).toBe('secondary');

    await act(async () => buttons[2]?.props.onPress?.());
    expect(actions.openBrowserDownload).toHaveBeenCalledWith(apkRelease);
  },
);

test('incompatiblePackage failure promotes browser download to primary and shows Android exit without later when required', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockDownload = { status: 'failed', release: apkRelease, reason: 'incompatiblePackage' };
  await act(async () => {
    renderer = create(tree(apkRelease, '2.0.0'));
  });
  expect(rendered()).toContain('appUpdate.incompatiblePackage');
  expect(rendered()).toContain('appUpdate.exit');
  expect(rendered()).not.toContain('appUpdate.later');
  const buttons = renderer.root.findAllByType(Button);
  expect(buttons.slice(0, 2).map((button) => button.props.testID)).toEqual([
    'app-update-browser-download',
    'app-update-retry',
  ]);
  expect(buttons[0]?.props.variant).toBe('default');
  expect(buttons[1]?.props.variant).toBe('secondary');
  expect(buttons[2]?.props.variant).toBe('ghost');

  await act(async () => buttons[0]?.props.onPress?.());
  expect(actions.openBrowserDownload).toHaveBeenCalledWith(apkRelease);
});
