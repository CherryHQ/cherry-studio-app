import {
  APP_UPDATE_STALE_MS,
  type AppUpdateChannel,
  type AppUpdateRelease,
  type AppUpdateResult,
  type DomesticAppStore,
} from '@/shared/contracts/appUpdate';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';

import {
  type AppUpdateNotificationBackend,
  createAppUpdateNotificationSource,
  isAppUpdateReleaseApplicable,
} from '../notificationSource';

function createMockBackend(options?: {
  channel?: AppUpdateChannel | null;
  domesticStore?: DomesticAppStore | null;
  version?: string | null;
  buildNumber?: number | null;
  checkResult?: AppUpdateResult;
  notesByLanguage?: Record<string, string | null>;
}) {
  const listeners = new Set<(result: AppUpdateResult) => void>();
  const channel: AppUpdateChannel | null = options?.channel === undefined ? 'apk' : options.channel;
  const domesticStore: DomesticAppStore | null = options?.domesticStore ?? null;
  const installed = {
    version: options?.version === undefined ? '1.9.0' : options.version,
    buildNumber: options?.buildNumber === undefined ? 19 : options.buildNumber,
  };
  let lastCheck: { result: AppUpdateResult; checkedAt: number } | null = null;
  let inFlight: Promise<AppUpdateResult> | null = null;

  const emit = (result: AppUpdateResult, checkedAt = Date.now()) => {
    lastCheck = { result, checkedAt };
    for (const listener of [...listeners]) listener(result);
  };

  const check = jest.fn(async (_signal?: AbortSignal, _options?: { force?: boolean }) => {
    const result: AppUpdateResult = options?.checkResult ?? {
      status: 'upToDate',
      currentVersion: installed.version ?? '1.9.0',
    };
    emit(result);
    return result;
  });

  const releaseNotes = jest.fn(async (release: AppUpdateRelease, language: string) => {
    if (options?.notesByLanguage && language in options.notesByLanguage) {
      return options.notesByLanguage[language] ?? null;
    }
    return release.notes;
  });

  const backend: AppUpdateNotificationBackend = {
    get channel() {
      return channel;
    },
    get isEnabled() {
      return channel !== null;
    },
    check,
    releaseNotes,
    getDomesticStore: () => domesticStore,
    getInstalledVersion: () => installed,
    getLastCheckSnapshot: () => lastCheck,
    getInFlightCheck: () => inFlight,
    subscribeCheck(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    backend,
    check,
    releaseNotes,
    emit,
    setInFlight(promise: Promise<AppUpdateResult> | null) {
      inFlight = promise;
    },
  };
}

const apk10: AppUpdateRelease = {
  channel: 'apk',
  id: 'apk:1.10.0',
  currentVersion: '1.9.0',
  latestVersion: '1.10.0',
  notes: '## Highlights\n\n- Faster startup',
  downloadUrl:
    'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v1.10.0/cherry-studio-1.10.0-android.apk',
  checksumUrl:
    'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v1.10.0/SHA256SUMS',
};

const apk11: AppUpdateRelease = {
  ...apk10,
  id: 'apk:1.11.0',
  latestVersion: '1.11.0',
  notes: '## Highlights\n\n- New tools',
  downloadUrl: apk10.downloadUrl.replaceAll('1.10.0', '1.11.0'),
  checksumUrl: apk10.checksumUrl.replace('1.10.0', '1.11.0'),
};

test('checks offline release applicability across channel, domestic store, version, and native build', () => {
  expect(
    isAppUpdateReleaseApplicable('apk:1.10.0', {
      channel: 'apk',
      domesticStore: null,
      version: '1.9.0',
      buildNumber: 19,
    }),
  ).toBe(true);
  expect(
    isAppUpdateReleaseApplicable('apk:1.10.0', {
      channel: 'apk',
      domesticStore: null,
      version: '1.10.0',
      buildNumber: 20,
    }),
  ).toBe(false);
  expect(
    isAppUpdateReleaseApplicable('apk:1.10.0', {
      channel: 'google-play',
      domesticStore: null,
      version: '1.9.0',
      buildNumber: 19,
    }),
  ).toBe(false);
  expect(
    isAppUpdateReleaseApplicable('app-store:123:1.10.0', {
      channel: 'app-store',
      domesticStore: null,
      version: '1.9.0',
      buildNumber: 19,
    }),
  ).toBe(true);
  expect(
    isAppUpdateReleaseApplicable('google-play:20', {
      channel: 'google-play',
      domesticStore: null,
      version: '1.9.0',
      buildNumber: 19,
    }),
  ).toBe(true);
  expect(
    isAppUpdateReleaseApplicable('google-play:20', {
      channel: 'google-play',
      domesticStore: null,
      version: '1.9.0',
      buildNumber: 20,
    }),
  ).toBe(false);
  expect(
    isAppUpdateReleaseApplicable('domestic-stores:com.example.app:xiaomi:20', {
      channel: 'domestic-stores',
      domesticStore: 'xiaomi',
      version: '1.9.0',
      buildNumber: 19,
    }),
  ).toBe(true);
  expect(
    isAppUpdateReleaseApplicable('domestic-stores:com.example.app:xiaomi:20', {
      channel: 'domestic-stores',
      domesticStore: 'honor',
      version: '1.9.0',
      buildNumber: 19,
    }),
  ).toBe(false);
  expect(
    isAppUpdateReleaseApplicable('domestic-stores:oppo:apk:1.10.0', {
      channel: 'domestic-stores',
      domesticStore: 'oppo',
      version: '1.9.0',
      buildNumber: 19,
    }),
  ).toBe(true);
  expect(
    isAppUpdateReleaseApplicable('domestic-stores:oppo:apk:1.10.0', {
      channel: 'domestic-stores',
      domesticStore: 'oppo',
      version: '1.10.0',
      buildNumber: 20,
    }),
  ).toBe(false);
});

test('caches localized release notes per (release, language) and keeps history quiet after supersession or upgrade', async () => {
  let items: NotificationItem[] = [];
  const updates = createMockBackend({
    channel: 'apk',
    version: '1.9.0',
    notesByLanguage: {
      'zh-CN': '## 更新亮点\n\n- 启动更快',
      'en-US': '## Highlights\n\n- Faster startup',
    },
  });
  const source = createAppUpdateNotificationSource(() => updates.backend);

  const sessionZh = source.connect({
    platform: 'android',
    language: 'zh-CN',
    read: () => items,
    write: (next) => {
      items = next;
    },
  });

  updates.emit({ status: 'available', ...apk10 });
  await sessionZh.whenReady?.();

  expect(items).toEqual([
    expect.objectContaining({
      id: 'app_update:apk:1.10.0',
      source: 'app_update',
      title: 'v1.10.0',
      body: '## 更新亮点\n\n- 启动更快',
      bodyFormat: 'markdown',
      read: false,
      action: 'open_app_update',
      actionTarget: 'apk:1.10.0',
      version: '1.10.0',
    }),
  ]);
  expect(items[0]?.expiresAt).toBeUndefined();
  expect(updates.releaseNotes).toHaveBeenCalledTimes(1);

  // Re-emitting the same release in the same language hits the notes cache and preserves read state.
  items = items.map((entry) => ({ ...entry, read: true }));
  const createdAt = items[0]!.createdAt;
  updates.emit({ status: 'available', ...apk10 });
  await sessionZh.whenReady?.();
  expect(updates.releaseNotes).toHaveBeenCalledTimes(1);
  expect(items[0]).toMatchObject({ createdAt, read: true, body: '## 更新亮点\n\n- 启动更快' });

  // Switching UI language fetches English notes once and preserves createdAt and read mark.
  sessionZh.dispose();
  const sessionEn = source.connect({
    platform: 'android',
    language: 'en-US',
    read: () => items,
    write: (next) => {
      items = next;
    },
  });
  await sessionEn.whenReady?.();
  expect(updates.releaseNotes).toHaveBeenCalledTimes(2);
  expect(items[0]).toMatchObject({
    createdAt,
    read: true,
    body: '## Highlights\n\n- Faster startup',
    action: 'open_app_update',
  });

  // Superseding with 1.11.0 keeps 1.10.0 in history with expiresAt: 0 and no update action.
  updates.emit({ status: 'available', ...apk11 });
  await sessionEn.whenReady?.();
  expect(items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'app_update:apk:1.11.0',
        version: '1.11.0',
        action: 'open_app_update',
        actionTarget: 'apk:1.11.0',
      }),
      expect.objectContaining({
        id: 'app_update:apk:1.10.0',
        version: '1.10.0',
        expiresAt: 0,
        action: undefined,
        actionTarget: undefined,
      }),
    ]),
  );
  sessionEn.dispose();

  // After upgrading to 1.11.0, connect reconciles offline and clears highlight/action immediately.
  const upgraded = createMockBackend({ channel: 'apk', version: '1.11.0' });
  const upgradedSource = createAppUpdateNotificationSource(() => upgraded.backend);
  const upgradedSession = upgradedSource.connect({
    platform: 'android',
    language: 'en-US',
    read: () => items,
    write: (next) => {
      items = next;
    },
  });
  expect(upgraded.check).not.toHaveBeenCalled();
  expect(items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'app_update:apk:1.11.0', expiresAt: 0, action: undefined }),
      expect.objectContaining({ id: 'app_update:apk:1.10.0', expiresAt: 0, action: undefined }),
    ]),
  );
  upgradedSession.dispose();
});

test('joins an in-flight passive check, respects 6h staleness, supports forced refresh, and preserves history on failure or upToDate', async () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  let items: NotificationItem[] = [];
  const playRelease: AppUpdateRelease = {
    channel: 'google-play',
    id: 'google-play:20',
    currentVersion: '1.9.0',
    latestVersion: null,
    notes: null,
    storeUrl: 'https://play.google.com/store/apps/details?id=com.example.app',
  };
  const updates = createMockBackend({
    channel: 'google-play',
    version: '1.9.0',
    buildNumber: 19,
    checkResult: { status: 'available', ...playRelease },
  });
  const source = createAppUpdateNotificationSource(() => updates.backend);
  const session = source.connect({
    platform: 'android',
    language: 'en-US',
    read: () => items,
    write: (next) => {
      items = next;
    },
  });

  // Passive refresh joins an already in-flight check instead of launching a second check().
  const inFlight = Promise.withResolvers<AppUpdateResult>();
  updates.setInFlight(inFlight.promise);
  const joined = session.refresh({ force: false, signal: new AbortController().signal });
  expect(updates.check).not.toHaveBeenCalled();
  updates.emit({ status: 'available', ...playRelease }, now);
  updates.setInFlight(null);
  inFlight.resolve({ status: 'available', ...playRelease });
  await joined;
  expect(items).toEqual([
    expect.objectContaining({
      id: 'app_update:google-play:20',
      bodyFormat: 'plain',
      action: 'open_app_update',
      actionTarget: 'google-play:20',
    }),
  ]);

  // Within 6 hours, passive refresh skips check().
  clock.mockReturnValue(now + APP_UPDATE_STALE_MS - 1_000);
  await session.refresh({ force: false, signal: new AbortController().signal });
  expect(updates.check).not.toHaveBeenCalled();

  // Forced refresh bypasses staleness; errors keep existing active item intact.
  updates.check.mockRejectedValueOnce(new Error('Store timeout'));
  await session.refresh({ force: true, signal: new AbortController().signal });
  expect(updates.check).toHaveBeenCalledTimes(1);
  expect(updates.check).toHaveBeenLastCalledWith(expect.any(AbortSignal), { force: true });
  expect(items[0]?.action).toBe('open_app_update');

  // After 6 hours, passive refresh runs and deactivates history when upToDate.
  clock.mockReturnValue(now + APP_UPDATE_STALE_MS);
  updates.check.mockImplementationOnce(async () => {
    const result: AppUpdateResult = { status: 'upToDate', currentVersion: '1.9.0' };
    updates.emit(result, now + APP_UPDATE_STALE_MS);
    return result;
  });
  await session.refresh({ force: false, signal: new AbortController().signal });
  expect(updates.check).toHaveBeenCalledTimes(2);
  expect(items).toEqual([
    expect.objectContaining({
      id: 'app_update:google-play:20',
      expiresAt: 0,
      action: undefined,
      actionTarget: undefined,
    }),
  ]);

  session.dispose();
  clock.mockRestore();
});
