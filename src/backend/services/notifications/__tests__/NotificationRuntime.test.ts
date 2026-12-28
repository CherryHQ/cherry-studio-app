import { CacheService, createInMemoryBackendCacheStorage } from '@/backend/data/cache';
import { NotificationRecordService } from '@/backend/data/services/notificationRecord';
import { HttpError } from '@/backend/services/http';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';
import { LATEST_PRIVACY_POLICY_VERSION } from '@/shared/utils/privacyConsent';

import {
  type NotificationFeedSource,
  type NotificationFeedSourceContext,
  NotificationRuntime,
} from '..';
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

async function setup(
  current: NotificationAccount | null,
  {
    consent = true,
    storage = createInMemoryBackendCacheStorage(),
    platform = 'ios',
    externalSources = [],
  }: {
    consent?: boolean;
    storage?: ReturnType<typeof createInMemoryBackendCacheStorage>;
    platform?: string;
    externalSources?: readonly NotificationFeedSource[];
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
    externalSources,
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

test('keeps external device sources alive across account switches, isolates refresh errors, and avoids re-fetching in-flight announcements on forced refresh', async () => {
  let activeContext: NotificationFeedSourceContext | null = null;
  const connectSpy = jest.fn();
  const refreshSpy = jest.fn(async (_options: { force: boolean; signal: AbortSignal }) => {});
  const disposeSpy = jest.fn();
  const externalSource: NotificationFeedSource = {
    source: 'app_update',
    storageKey: (platform) => `app_update:${platform}`,
    connect(context) {
      connectSpy(context.platform, context.language);
      activeContext = context;
      return {
        refresh: refreshSpy,
        dispose: disposeSpy,
      };
    },
  };

  const pendingAnnouncements = Promise.withResolvers<unknown>();
  mockRequest.mockReturnValueOnce(pendingAnnouncements.promise);

  const { runtime, records, change, close } = await setup(null, {
    platform: 'android',
    externalSources: [externalSource],
  });

  runtime.connect('zh-CN');
  const initialScope = runtime.getState().scope;
  expect(connectSpy).toHaveBeenCalledTimes(1);
  expect(connectSpy).toHaveBeenLastCalledWith('android', 'zh-CN');
  expect(refreshSpy).not.toHaveBeenCalled();

  // Pulling to force-refresh while initial announcements are still in flight reuses the announcement request.
  const forced = runtime.refresh({ force: true });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(refreshSpy).toHaveBeenCalledTimes(1);
  expect(refreshSpy).toHaveBeenLastCalledWith({ force: true, signal: expect.any(AbortSignal) });
  pendingAnnouncements.resolve({ data: { items: [], total: 0 } });
  await forced;
  expect(runtime.getState().refreshing).toBe(false);

  const item: NotificationItem = {
    id: 'app_update:apk:1.10.0',
    source: 'app_update',
    title: 'v1.10.0',
    body: '- Faster startup',
    bodyFormat: 'markdown',
    createdAt: Date.now(),
    read: false,
    action: 'open_app_update',
    actionTarget: 'apk:1.10.0',
    version: '1.10.0',
  };
  activeContext!.write([item]);
  expect(records.unreadCount(initialScope)).toBe(1);
  records.markRead(initialScope, [item.id]);

  // Cloud account transitions keep the device-scoped external session alive and preserve read receipts.
  const signedInScope = change(account('a', async () => page([], 'c1')));
  await runtime.refresh();
  expect(connectSpy).toHaveBeenCalledTimes(1);
  expect(disposeSpy).not.toHaveBeenCalled();
  expect(records.list(signedInScope)).toEqual([
    expect.objectContaining({ id: item.id, read: true, highlighted: false }),
  ]);

  // External source refresh failures stay isolated and do not mark the inbox failed.
  refreshSpy.mockRejectedValueOnce(new Error('Source unavailable'));
  await runtime.refresh({ force: true });
  expect(runtime.getState().failed).toBe(false);

  // Deactivating via generic expiresAt: 0 clears highlight while keeping history.
  activeContext!.write([
    {
      ...item,
      read: false,
      action: undefined,
      actionTarget: undefined,
      expiresAt: 0,
    },
  ]);
  expect(records.unreadCount(signedInScope)).toBe(0);
  expect(records.list(signedInScope)).toEqual([
    expect.objectContaining({ id: item.id, highlighted: false, action: undefined }),
  ]);

  // Language switch disposes the old external session and reconnects with the new language.
  runtime.connect('en-US');
  await runtime.refresh();
  expect(disposeSpy).toHaveBeenCalledTimes(1);
  expect(connectSpy).toHaveBeenCalledTimes(2);
  expect(connectSpy).toHaveBeenLastCalledWith('android', 'en-US');

  await close();
  expect(disposeSpy).toHaveBeenCalledTimes(2);
});
