import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ApkUpdateRelease, AppUpdateDownload } from '@/shared/contracts/appUpdate';

import { useAppUpdateAction } from '../useAppUpdateAction';

const mockCheck = jest.fn(async () => {});
let mockEnabled = true;
let mockDownload: AppUpdateDownload = { status: 'idle' };
const downloadListeners = new Set<() => void>();

const mockModule = {
  get isEnabled() {
    return mockEnabled;
  },
  getDownload: () => mockDownload,
  subscribeDownload: (listener: () => void) => {
    downloadListeners.add(listener);
    return () => {
      downloadListeners.delete(listener);
    };
  },
};

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockModule,
}));
jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
jest.mock('../AppUpdateProvider', () => ({
  useAppUpdateActions: () => ({ check: mockCheck }),
}));

const release: ApkUpdateRelease = {
  channel: 'apk',
  id: 'apk:1.10.0',
  currentVersion: '1.9.0',
  latestVersion: '1.10.0',
  notes: null,
  downloadUrl:
    'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v1.10.0/cherry-studio-1.10.0-android.apk',
  checksumUrl:
    'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v1.10.0/SHA256SUMS',
};

let snapshot: ReturnType<typeof useAppUpdateAction>;
let renderer: ReactTestRenderer;

function Probe({ targetId }: { targetId?: string }) {
  const current = useAppUpdateAction(targetId);
  useLayoutEffect(() => {
    snapshot = current;
  });
  return null;
}

function setDownload(next: AppUpdateDownload) {
  mockDownload = next;
  for (const listener of [...downloadListeners]) listener();
}

beforeEach(() => {
  jest.clearAllMocks();
  downloadListeners.clear();
  mockEnabled = true;
  mockDownload = { status: 'idle' };
});

afterEach(() => {
  act(() => renderer?.unmount());
});

test('reflects transfer status only for the matching release target and delegates openUpdate to check', () => {
  act(() => {
    renderer = create(<Probe targetId="apk:1.10.0" />);
  });
  expect(snapshot.isAvailable).toBe(true);
  expect(snapshot.statusLabel).toBeNull();

  act(() => {
    setDownload({ status: 'downloading', release, receivedBytes: 10, totalBytes: 100 });
  });
  expect(snapshot.statusLabel).toBe('appUpdate.downloading');

  act(() => {
    setDownload({ status: 'verifying', release });
  });
  expect(snapshot.statusLabel).toBe('appUpdate.verifying');

  act(() => {
    setDownload({ status: 'ready', release });
  });
  expect(snapshot.statusLabel).toBe('appUpdate.install');

  // A different targetId ignores another release's transfer state.
  act(() => {
    renderer.update(<Probe targetId="apk:1.11.0" />);
  });
  expect(snapshot.statusLabel).toBeNull();

  act(() => {
    snapshot.openUpdate();
  });
  expect(mockCheck).toHaveBeenCalledTimes(1);
});

test('reports unavailable when app updates are disabled for the current channel', () => {
  mockEnabled = false;
  act(() => {
    renderer = create(<Probe targetId="apk:1.10.0" />);
  });
  expect(snapshot.isAvailable).toBe(false);
});
