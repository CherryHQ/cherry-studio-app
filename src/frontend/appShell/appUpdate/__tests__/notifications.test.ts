import { cacheService } from '@/frontend/data/CacheService';
import type { AppUpdateRelease } from '@/shared/contracts/appUpdate';
import type { AppUpdateNotificationRecord } from '@/shared/data/cache/cacheSchemas';

import { markAppUpdateNotificationsRead, reconcileAppUpdateNotifications } from '../notifications';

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
  notes: '- New tools',
  downloadUrl: apk10.downloadUrl.replaceAll('1.10.0', '1.11.0'),
  checksumUrl: apk10.checksumUrl.replace('1.10.0', '1.11.0'),
};

beforeEach(() => {
  cacheService.deletePersist('app_update.notifications');
});

test('records a discovered update, preserves read state and discoveredAt, and updates localized notes', () => {
  const first = reconcileAppUpdateNotifications([], {
    result: { status: 'available', ...apk10 },
    notes: '## 更新亮点',
    installedVersion: '1.9.0',
    installedBuild: '19',
    isEnabled: true,
    now: 1000,
  });

  expect(first).toEqual([
    {
      id: 'apk:1.10.0',
      version: '1.10.0',
      notes: '## 更新亮点',
      markdown: true,
      discoveredAt: 1000,
      discoveredOnBuild: '19',
      read: false,
      active: true,
    },
  ]);

  const readFirst: AppUpdateNotificationRecord[] = [{ ...first[0]!, read: true }];
  const updated = reconcileAppUpdateNotifications(readFirst, {
    result: { status: 'available', ...apk10 },
    notes: '## English notes',
    installedVersion: '1.9.0',
    installedBuild: '19',
    isEnabled: true,
    now: 2000,
  });

  expect(updated).toEqual([
    expect.objectContaining({
      id: 'apk:1.10.0',
      notes: '## English notes',
      discoveredAt: 1000,
      read: true,
      active: true,
    }),
  ]);
});

test('keeps superseded, upgraded, and up-to-date entries quietly in history', () => {
  const initial = reconcileAppUpdateNotifications([], {
    result: { status: 'available', ...apk10 },
    notes: apk10.notes,
    installedVersion: '1.9.0',
    installedBuild: '19',
    isEnabled: true,
    now: 1000,
  });

  const superseded = reconcileAppUpdateNotifications(initial, {
    result: { status: 'available', ...apk11 },
    notes: apk11.notes,
    installedVersion: '1.9.0',
    installedBuild: '19',
    isEnabled: true,
    now: 2000,
  });
  expect(superseded).toEqual([
    expect.objectContaining({ id: 'apk:1.11.0', active: true, read: false }),
    expect.objectContaining({ id: 'apk:1.10.0', active: false, read: false }),
  ]);

  // Upgrading binary deactivates immediately offline via version or native build change.
  const upgradedOffline = reconcileAppUpdateNotifications(superseded, {
    installedVersion: '1.11.0',
    installedBuild: '21',
    isEnabled: true,
    now: 3000,
  });
  expect(upgradedOffline.every((entry) => !entry.active)).toBe(true);
  expect(upgradedOffline).toHaveLength(2);

  // Build-only updates (such as Google Play) also deactivate offline when native build advances.
  const playInitial = reconcileAppUpdateNotifications([], {
    result: {
      status: 'available',
      channel: 'google-play',
      id: 'google-play:20',
      currentVersion: '1.9.0',
      latestVersion: null,
      notes: null,
      storeUrl: 'https://play.google.com/store/apps/details?id=com.example.app',
    },
    installedVersion: '1.9.0',
    installedBuild: '19',
    isEnabled: true,
    now: 1000,
  });
  expect(playInitial[0]).toMatchObject({ id: 'google-play:20', markdown: false, active: true });

  const playUpgraded = reconcileAppUpdateNotifications(playInitial, {
    installedVersion: '1.9.0',
    installedBuild: '20',
    isEnabled: true,
    now: 2000,
  });
  expect(playUpgraded[0]?.active).toBe(false);

  // Live upToDate deactivates active entries without discarding history.
  const upToDate = reconcileAppUpdateNotifications(initial, {
    result: { status: 'upToDate', currentVersion: '1.9.0' },
    installedVersion: '1.9.0',
    installedBuild: '19',
    isEnabled: true,
    now: 4000,
  });
  expect(upToDate).toEqual([expect.objectContaining({ id: 'apk:1.10.0', active: false })]);
});

test('marks persisted update notifications as read by release id', () => {
  cacheService.setPersist('app_update.notifications', [
    {
      id: 'apk:1.10.0',
      version: '1.10.0',
      notes: 'Notes',
      markdown: true,
      discoveredAt: 1000,
      discoveredOnBuild: '19',
      read: false,
      active: true,
    },
  ]);

  markAppUpdateNotificationsRead(['apk:1.10.0']);
  expect(cacheService.getPersist('app_update.notifications')).toEqual([
    expect.objectContaining({ id: 'apk:1.10.0', read: true, active: true }),
  ]);
});
