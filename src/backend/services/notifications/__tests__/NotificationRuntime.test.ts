import { CacheService, createInMemoryBackendCacheStorage } from '@/backend/data/cache';
import { NotificationRecordService } from '@/backend/data/services/notificationRecord';
import { HttpError } from '@/backend/services/http';
import type {
  AppUpdateChannel,
  AppUpdateRelease,
  AppUpdateResult,
} from '@/shared/contracts/appUpdate';
import { LATEST_PRIVACY_POLICY_VERSION } from '@/shared/utils/privacyConsent';

import { type AppUpdateNotificationSource, NotificationRuntime } from '..';
import type { NotificationAccount } from '../cloudNotificationClient';

const mockRequest = jest.fn();
jest.mock('@/backend/services/http', () => ({
  ...jest.requireActual('@/backend/services/http'),
  createHttpClient: () => ({ request: (...args: unknown[]) => mockRequest(...args) }),
}));

const day = 86_400_000;
const date = (offset: number) => new Date(Date.now() + day * offset).toISOString();
const announcement = {
  id: 'news',
  title: '维护通知',
  content: '请提前保存工作。',
  published_at: '2026-11-05T08:00:00Z',
  language: 'zh',
  platforms: ['ios'],
  product: 'mobile',
};
function message(id: string, daysAgo = 0) {
  return {
    id,
    title: 'Renewed',
    body: 'Your plan was renewed',
    type: 'subscription.renewed',
    action: 'open_subscription',
    created_at: date(-daysAgo),
    expires_at: date(7 - daysAgo),
    refresh: ['account', 'models'],
  };
}
function page(items: unknown[], cursor: string, more = false) {
  return { items, next_cursor: cursor, has_more: more };
}
function account(scope: string, list: NotificationAccount['list']) {
  return { scope, list, signal: new AbortController().signal };
}

function createMockAppUpdate(options?: {
  channel?: AppUpdateChannel | null;
  version?: string | null;
  buildNumber?: number | null;
  checkResult?: AppUpdateResult;
  notesByLanguage?: Record<string, string | null>;
}) {
  const listeners = new Set<(result: AppUpdateResult) => void>();
  const channel: AppUpdateChannel | null = options?.channel === undefined ? 'apk' : options.channel;
  const installed = {
    version: options?.version === undefined ? '1.9.0' : options.version,
    buildNumber: options?.buildNumber === undefined ? 19 : options.buildNumber,
  };
  let lastCheck: { result: AppUpdateResult; checkedAt: number } | null = null;
  let checking = false;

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

  const source: AppUpdateNotificationSource = {
    get channel() {
      return channel;
    },
    get isEnabled() {
      return channel !== null;
    },
    check,
    releaseNotes,
    getInstalledVersion: () => installed,
    getLastCheck: () => lastCheck,
    isChecking: () => checking,
    subscribeCheck(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    source,
    check,
    releaseNotes,
    emit,
    setChecking(value: boolean) {
      checking = value;
    },
  };
}

async function setup(
  current: NotificationAccount | null,
  {
    consent = true,
    storage = createInMemoryBackendCacheStorage(),
    platform = 'ios',
    appUpdate,
  }: {
    consent?: boolean;
    storage?: ReturnType<typeof createInMemoryBackendCacheStorage>;
    platform?: string;
    appUpdate?: AppUpdateNotificationSource;
  } = {},
) {
  const cache = new CacheService(storage);
  await cache._doInit();
  const records = new NotificationRecordService(cache);
  let changed = () => {};
  const cloud = {
    getNotificationAccount: () => current,
    refresh: jest.fn().mockResolvedValue(undefined),
    subscribe(listener: () => void) {
      changed = listener;
      return () => {};
    },
  };
  const runtime = new NotificationRuntime(
    records,
    cloud,
    {
      getMultipleCached: jest.fn().mockReturnValue({
        id: 'this-device',
        enabled: consent,
        version: LATEST_PRIVACY_POLICY_VERSION,
      }),
      subscribeChange: () => () => () => {},
    },
    platform,
    appUpdate ? () => appUpdate : undefined,
  );
  return {
    runtime,
    records,
    cloud,
    storage,
    async open(language = 'zh-CN') {
      runtime.connect(language);
      await runtime.refresh();
      return runtime.getState().scope;
    },
    change(next: NotificationAccount | null) {
      current = next;
      changed();
      return runtime.getState().scope;
    },
    async close() {
      runtime.dispose();
      await cache._doStop();
    },
  };
}

beforeEach(() => {
  mockRequest.mockReset().mockResolvedValue({ data: { items: [], total: 0 } });
});

test('uses one mobile audience per page, retains edits and reads, and replaces only complete listings', async () => {
  const { runtime, records, open, close } = await setup(null);
  const first = { data: { items: [announcement], total: 2 } };
  const second = { data: { items: [{ ...announcement, id: 'next' }], total: 2 } };
  mockRequest.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const scope = await open('zh-TW');
  expect(mockRequest).toHaveBeenCalledTimes(2);
  for (const offset of [0, 1]) {
    expect(mockRequest).toHaveBeenNthCalledWith(
      offset + 1,
      expect.objectContaining({
        path: '/api/announcements',
        query: { product: 'mobile', language: 'zh', platform: 'ios', limit: 20, offset },
        headers: { 'Client-Id': 'this-device' },
      }),
    );
  }
  const snapshot = records.list(scope).map((item) => item.id);
  expect(records.unreadCount(scope)).toBe(2);
  mockRequest.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('offline'));
  await runtime.refresh();
  expect(runtime.getState().failed).toBe(true);
  expect(records.list(scope)).toHaveLength(2);
  mockRequest.mockResolvedValueOnce({
    data: {
      total: 2,
      items: [
        { ...announcement, title: 'Updated' },
        { ...announcement, id: 'new' },
      ],
    },
  });
  await runtime.refresh();
  records.markRead(scope, snapshot);
  expect(records.unreadCount(scope)).toBe(1);
  expect(records.list(scope)).toContainEqual(
    expect.objectContaining({ title: 'Updated', read: true }),
  );
  mockRequest.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  await runtime.refresh();
  expect(records.list(scope)).toContainEqual(
    expect.objectContaining({ title: announcement.title, read: true }),
  );
  await runtime.refresh();
  expect(records.list(scope)).toEqual([]);
  await close();
});

test('without collection consent only requests public content, and drops late results for the old language', async () => {
  const { runtime, records, open, close } = await setup(null, { consent: false });
  const response = Promise.withResolvers<unknown>();
  mockRequest.mockReturnValueOnce(response.promise);
  const old = open();
  const scope = await open('ja-JP');
  response.resolve({ data: { items: [announcement], total: 1 } });
  await old;
  expect(mockRequest).toHaveBeenLastCalledWith(
    expect.objectContaining({
      query: expect.objectContaining({ language: 'en' }),
      headers: undefined,
    }),
  );
  expect(runtime.getState().scope).toBe(scope);
  expect(records.list(scope)).toEqual([]);
  await close();
});

test('replays 30 days, keeps expired history quiet, deduplicates, and restores receipts after cursor reset', async () => {
  const latest = message('new');
  const list = jest
    .fn()
    .mockResolvedValueOnce(page([message('trimmed', 31), message('old', 8)], 'first', true))
    .mockResolvedValueOnce(
      page([latest, latest, { ...message('other', 1), type: 'future.event' }], 'last'),
    );
  const user = account('a', list);
  const first = await setup(user);
  const scope = await first.open();
  expect(list.mock.calls).toEqual([[undefined], ['first']]);
  expect(first.cloud.refresh).toHaveBeenCalledTimes(1);
  expect(first.records.unreadCount(scope)).toBe(2);
  const rows = first.records.list(scope);
  expect(rows.map((item) => item.id)).toEqual(['cloud:new', 'cloud:other', 'cloud:old']);
  expect(rows[0]?.action).toBe('open_subscription');
  expect(rows[1]?.action).toBeUndefined();
  expect(rows[2]).toMatchObject({ read: false, highlighted: false });
  first.records.markRead(scope, ['cloud:new']);
  await first.close();

  const second = await setup(user, { storage: first.storage });
  list
    .mockClear()
    .mockRejectedValueOnce(
      new HttpError('expired', {
        kind: 'http',
        status: 410,
        code: 'RESYNC_REQUIRED',
      }),
    )
    .mockResolvedValueOnce(page([latest], 'reset'));
  const next = await second.open();
  expect(list.mock.calls).toEqual([['last'], [undefined]]);
  expect(second.records.list(next)).toEqual([
    expect.objectContaining({ id: 'cloud:new', read: true }),
  ]);
  expect(second.records.cursor).toBe('reset');
  await second.close();
});

test('retains messages without advancing the cursor on a failed account refresh', async () => {
  const list = jest
    .fn()
    .mockResolvedValueOnce(page([], 'start'))
    .mockResolvedValue(page([message('new')], 'done'));
  const { runtime, records, open, cloud, close } = await setup(account('a', list));
  const scope = await open();
  cloud.refresh.mockRejectedValueOnce(new Error('offline'));
  await runtime.refresh();
  expect(records.cursor).toBe('start');
  expect(records.unreadCount(scope)).toBe(1);
  records.markRead(scope, ['cloud:new']);
  await runtime.refresh();
  expect(list.mock.calls).toEqual([[undefined], ['start'], ['start']]);
  expect(records.cursor).toBe('done');
  expect(records.unreadCount(scope)).toBe(0);
  await close();
});

test('separates accounts, including late reads and writes, and stops requesting a disabled service', async () => {
  const pending = Promise.withResolvers<unknown>();
  const list = jest
    .fn()
    .mockResolvedValueOnce(page([message('one')], 'a'))
    .mockReturnValueOnce(pending.promise);
  const { runtime, records, open, change, close } = await setup(account('a', list));
  mockRequest.mockResolvedValue({ data: { items: [announcement], total: 1 } });
  const scopeA = await open();
  records.markRead(
    scopeA,
    records
      .list(scopeA)
      .filter((item) => item.source === 'announcement')
      .map((item) => item.id),
  );
  const oldRequest = runtime.refresh();
  const scopeB = change(account('b', async () => page([message('one')], 'b')));
  expect(records.list(scopeA)).toEqual([]);
  expect(records.unreadCount(scopeB)).toBe(0);
  await runtime.refresh();
  pending.resolve(page([message('late')], 'stale'));
  await oldRequest;
  records.markRead(scopeA, ['cloud:one']);
  expect(records.unreadCount(scopeB)).toBe(1);
  expect(records.cursor).toBe('b');
  const guest = change(null);
  expect(records.unreadCount(guest)).toBe(0);
  expect(records.list(guest)).toEqual([
    expect.objectContaining({ source: 'announcement', read: true }),
  ]);
  const disabled = jest
    .fn()
    .mockRejectedValue(new HttpError('disabled', { kind: 'http', status: 404 }));
  const disabledScope = change(account('a', disabled));
  await runtime.refresh();
  await runtime.refresh();
  expect(disabled).toHaveBeenCalledTimes(1);
  expect(runtime.getState().failed).toBe(false);
  expect(records.list(disabledScope)).toEqual([
    expect.objectContaining({ source: 'announcement', read: true }),
  ]);
  await close();
});

test('records external app updates with localized notes, preserves read receipts across language and account changes, and avoids duplicate cold-start checks', async () => {
  const apkRelease: AppUpdateRelease = {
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
  const updates = createMockAppUpdate({
    channel: 'apk',
    version: '1.9.0',
    notesByLanguage: {
      'zh-CN': '## 更新亮点\n\n- 启动更快',
      'en-US': '## Highlights\n\n- Faster startup',
    },
  });
  const { runtime, records, open, change, close } = await setup(null, {
    platform: 'android',
    appUpdate: updates.source,
  });

  const scopeZh = await open('zh-CN');
  expect(updates.check).not.toHaveBeenCalled();

  updates.emit({ status: 'available', ...apkRelease });
  await Promise.resolve();
  await Promise.resolve();

  expect(records.unreadCount(scopeZh)).toBe(1);
  const [firstItem] = records.list(scopeZh);
  expect(firstItem).toMatchObject({
    id: 'app_update:apk:1.10.0',
    source: 'app_update',
    body: '## 更新亮点\n\n- 启动更快',
    read: false,
    highlighted: true,
    action: 'open_app_update',
    appUpdate: {
      releaseId: 'apk:1.10.0',
      channel: 'apk',
      version: '1.10.0',
      bodyFormat: 'markdown',
      active: true,
    },
  });

  records.markRead(scopeZh, ['app_update:apk:1.10.0']);
  expect(records.unreadCount(scopeZh)).toBe(0);

  // Signing into a Cloud account preserves device-scoped app update notifications and read marks.
  const signedInScope = change(account('a', async () => page([], 'c1')));
  await runtime.refresh();
  expect(records.list(signedInScope)).toEqual([
    expect.objectContaining({
      id: 'app_update:apk:1.10.0',
      createdAt: firstItem?.createdAt,
      read: true,
      highlighted: false,
      action: 'open_app_update',
    }),
  ]);

  // Switching app language refreshes localized release notes without losing createdAt or read state.
  const scopeEn = await open('en-US');
  expect(records.list(scopeEn)).toEqual([
    expect.objectContaining({
      id: 'app_update:apk:1.10.0',
      createdAt: firstItem?.createdAt,
      body: '## Highlights\n\n- Faster startup',
      read: true,
      highlighted: false,
      action: 'open_app_update',
    }),
  ]);
  await close();
});

test('keeps superseded and upgraded app update notifications in history without highlight or update action', async () => {
  const storage = createInMemoryBackendCacheStorage();
  const release10: AppUpdateRelease = {
    channel: 'apk',
    id: 'apk:1.10.0',
    currentVersion: '1.9.0',
    latestVersion: '1.10.0',
    notes: '- 1.10.0 notes',
    downloadUrl:
      'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v1.10.0/cherry-studio-1.10.0-android.apk',
    checksumUrl:
      'https://gitcode.com/CherryHQ/cherry-studio-app/releases/download/v1.10.0/SHA256SUMS',
  };
  const release11: AppUpdateRelease = {
    ...release10,
    id: 'apk:1.11.0',
    latestVersion: '1.11.0',
    notes: '- 1.11.0 notes',
    downloadUrl: release10.downloadUrl.replaceAll('1.10.0', '1.11.0'),
    checksumUrl: release10.checksumUrl.replace('1.10.0', '1.11.0'),
  };
  const updates = createMockAppUpdate({ channel: 'apk', version: '1.9.0' });
  const first = await setup(null, { platform: 'android', storage, appUpdate: updates.source });
  const scope = await first.open('zh-CN');

  updates.emit({ status: 'available', ...release10 });
  await Promise.resolve();
  await Promise.resolve();
  expect(first.records.unreadCount(scope)).toBe(1);

  updates.emit({ status: 'available', ...release11 });
  await Promise.resolve();
  await Promise.resolve();
  expect(first.records.unreadCount(scope)).toBe(1);
  expect(first.records.list(scope)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'app_update:apk:1.11.0',
        highlighted: true,
        action: 'open_app_update',
        appUpdate: expect.objectContaining({ version: '1.11.0', active: true }),
      }),
      expect.objectContaining({
        id: 'app_update:apk:1.10.0',
        highlighted: false,
        action: undefined,
        appUpdate: expect.objectContaining({ version: '1.10.0', active: false }),
      }),
    ]),
  );
  await first.close();

  // After upgrading to 1.11.0, offline reconciliation on launch immediately clears highlight and action.
  const upgradedUpdates = createMockAppUpdate({ channel: 'apk', version: '1.11.0' });
  const second = await setup(null, {
    platform: 'android',
    storage,
    appUpdate: upgradedUpdates.source,
  });
  const upgradedScope = await second.open('zh-CN');
  expect(upgradedUpdates.check).not.toHaveBeenCalled();
  expect(second.records.unreadCount(upgradedScope)).toBe(0);
  expect(second.records.list(upgradedScope)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'app_update:apk:1.11.0',
        highlighted: false,
        action: undefined,
        appUpdate: expect.objectContaining({ active: false }),
      }),
      expect.objectContaining({
        id: 'app_update:apk:1.10.0',
        highlighted: false,
        action: undefined,
        appUpdate: expect.objectContaining({ active: false }),
      }),
    ]),
  );
  await second.close();
});

test('reconciles build-number updates offline for Google Play and native domestic stores', async () => {
  const storage = createInMemoryBackendCacheStorage();
  const xiaomiRelease: AppUpdateRelease = {
    channel: 'domestic-stores',
    store: 'xiaomi',
    id: 'domestic-stores:com.example.app:xiaomi:20',
    currentVersion: '1.9.0',
    latestVersion: '1.9.0',
    notesSource: 'store',
    notes: 'Bug fixes',
  };
  const beforeUpgrade = createMockAppUpdate({
    channel: 'domestic-stores',
    version: '1.9.0',
    buildNumber: 19,
  });
  const first = await setup(null, {
    platform: 'android',
    storage,
    appUpdate: beforeUpgrade.source,
  });
  const scope = await first.open('zh-CN');
  beforeUpgrade.emit({ status: 'available', ...xiaomiRelease });
  await Promise.resolve();
  await Promise.resolve();
  expect(first.records.list(scope)).toEqual([
    expect.objectContaining({
      id: 'app_update:domestic-stores:com.example.app:xiaomi:20',
      highlighted: true,
      action: 'open_app_update',
      appUpdate: expect.objectContaining({ bodyFormat: 'plain', active: true }),
    }),
  ]);
  await first.close();

  // Same display version with build 19 stays active; upgrading to build 20 deactivates it offline.
  const sameBuild = createMockAppUpdate({
    channel: 'domestic-stores',
    version: '1.9.0',
    buildNumber: 19,
  });
  const second = await setup(null, { platform: 'android', storage, appUpdate: sameBuild.source });
  const scopeSame = await second.open('zh-CN');
  expect(second.records.unreadCount(scopeSame)).toBe(1);
  await second.close();

  const newerBuild = createMockAppUpdate({
    channel: 'domestic-stores',
    version: '1.9.0',
    buildNumber: 20,
  });
  const third = await setup(null, { platform: 'android', storage, appUpdate: newerBuild.source });
  const scopeUpgraded = await third.open('zh-CN');
  expect(third.records.unreadCount(scopeUpgraded)).toBe(0);
  expect(third.records.list(scopeUpgraded)).toEqual([
    expect.objectContaining({
      id: 'app_update:domestic-stores:com.example.app:xiaomi:20',
      highlighted: false,
      action: undefined,
      appUpdate: expect.objectContaining({ active: false }),
    }),
  ]);
  await third.close();
});

test('respects passive 6-hour staleness and in-flight checks, supports forced refresh, and keeps inbox healthy on update check failure', async () => {
  const now = Date.UTC(2026, 11, 28, 10, 0, 0);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  const playRelease: AppUpdateRelease = {
    channel: 'google-play',
    id: 'google-play:20',
    currentVersion: '1.9.0',
    latestVersion: null,
    notes: null,
    storeUrl: 'https://play.google.com/store/apps/details?id=com.example.app',
  };
  const updates = createMockAppUpdate({
    channel: 'google-play',
    version: '1.9.0',
    buildNumber: 19,
    checkResult: { status: 'available', ...playRelease },
  });
  const { runtime, records, open, close } = await setup(null, {
    platform: 'android',
    appUpdate: updates.source,
  });

  const scope = await open('en-US');
  expect(updates.check).not.toHaveBeenCalled();

  // Skips passive refresh while another check is already in flight.
  updates.setChecking(true);
  await runtime.refresh();
  expect(updates.check).not.toHaveBeenCalled();

  // Passive refresh runs when no check has completed yet.
  updates.setChecking(false);
  await runtime.refresh();
  expect(updates.check).toHaveBeenCalledTimes(1);
  expect(updates.check).toHaveBeenLastCalledWith(expect.any(AbortSignal), { force: false });
  expect(records.unreadCount(scope)).toBe(1);

  // Within 6 hours, passive refresh does not re-check.
  clock.mockReturnValue(now + 5 * 60 * 60 * 1000);
  await runtime.refresh();
  expect(updates.check).toHaveBeenCalledTimes(1);

  // Forced refresh runs immediately, and an update failure preserves the active item without failing the inbox.
  updates.check.mockRejectedValueOnce(new Error('Store timeout'));
  await runtime.refresh({ forceAppUpdate: true });
  expect(updates.check).toHaveBeenCalledTimes(2);
  expect(updates.check).toHaveBeenLastCalledWith(expect.any(AbortSignal), { force: true });
  expect(runtime.getState().failed).toBe(false);
  expect(records.unreadCount(scope)).toBe(1);

  // After 6 hours, passive refresh checks again and deactivates history on upToDate.
  clock.mockReturnValue(now + 6 * 60 * 60 * 1000);
  updates.check.mockImplementationOnce(async () => {
    const result: AppUpdateResult = { status: 'upToDate', currentVersion: '1.9.0' };
    updates.emit(result);
    return result;
  });
  await runtime.refresh();
  expect(updates.check).toHaveBeenCalledTimes(3);
  expect(records.unreadCount(scope)).toBe(0);
  expect(records.list(scope)).toEqual([
    expect.objectContaining({
      id: 'app_update:google-play:20',
      highlighted: false,
      action: undefined,
      appUpdate: expect.objectContaining({ active: false }),
    }),
  ]);

  clock.mockRestore();
  await close();
});
