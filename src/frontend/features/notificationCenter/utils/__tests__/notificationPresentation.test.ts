import type { Translate } from '@/frontend/i18n';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';

import {
  getNotificationSourceLabel,
  getNotificationSummary,
  getNotificationTitle,
  isMarkdownNotificationBody,
} from '../notificationPresentation';

const translate = ((key: string, options?: Record<string, unknown>) =>
  options && 'version' in options ? `${key}:${String(options.version)}` : key) as Translate;

function makeAppUpdate(
  overrides: Partial<NotificationItem> & {
    appUpdate?: Partial<NonNullable<NotificationItem['appUpdate']>>;
  } = {},
): NotificationItem {
  const { appUpdate, ...rest } = overrides;
  return {
    id: 'app_update:apk:1.10.0',
    source: 'app_update',
    title: '',
    body: '## Highlights\n\n- **Faster** startup\n\nSecond paragraph',
    createdAt: 1_700_000_000_000,
    read: false,
    action: 'open_app_update',
    ...rest,
    appUpdate: {
      releaseId: 'apk:1.10.0',
      channel: 'apk',
      version: '1.10.0',
      bodyFormat: 'markdown',
      active: true,
      ...appUpdate,
    },
  };
}

test('resolves localized labels and titles for announcements, cloud events, and app updates', () => {
  const announcement: NotificationItem = {
    id: 'announcement:1:a',
    source: 'announcement',
    title: 'Maintenance',
    body: '**Planned** downtime',
    createdAt: 1,
    read: false,
  };
  const cloud: NotificationItem = {
    id: 'cloud:1',
    source: 'cloud',
    title: 'Plan renewed',
    body: 'Renewed cleanly',
    createdAt: 1,
    read: false,
  };
  const versioned = makeAppUpdate();
  const playUpdate = makeAppUpdate({
    id: 'app_update:google-play:20',
    body: '',
    appUpdate: {
      releaseId: 'google-play:20',
      channel: 'google-play',
      version: null,
      bodyFormat: 'plain',
      active: true,
    },
  });

  expect(getNotificationSourceLabel(announcement, translate)).toBe('notificationCenter.official');
  expect(getNotificationSourceLabel(cloud, translate)).toBe('Cherry Cloud');
  expect(getNotificationSourceLabel(versioned, translate)).toBe('notificationCenter.appUpdate');

  expect(getNotificationTitle(announcement, translate)).toBe('Maintenance');
  expect(getNotificationTitle(cloud, translate)).toBe('Plan renewed');
  expect(getNotificationTitle(versioned, translate)).toBe('appUpdate.foundVersion:1.10.0');
  expect(getNotificationTitle(playUpdate, translate)).toBe('appUpdate.confirmTitle');
});

test('distinguishes markdown and plain-text app update bodies and handles empty summaries by active state', () => {
  const markdownUpdate = makeAppUpdate();
  const storeUpdate = makeAppUpdate({
    body: 'Plain store notes\n\nMore details',
    appUpdate: { channel: 'app-store', bodyFormat: 'plain' },
  });
  const activeNoNotes = makeAppUpdate({
    body: '   ',
    appUpdate: { channel: 'google-play', version: null, bodyFormat: 'plain', active: true },
  });
  const inactiveNoNotes = makeAppUpdate({
    body: '',
    action: undefined,
    appUpdate: { channel: 'google-play', version: null, bodyFormat: 'plain', active: false },
  });

  expect(isMarkdownNotificationBody(markdownUpdate)).toBe(true);
  expect(isMarkdownNotificationBody(storeUpdate)).toBe(false);
  expect(getNotificationSummary(markdownUpdate, translate)).toBe(
    'Highlights - Faster startup Second paragraph',
  );
  expect(getNotificationSummary(storeUpdate, translate)).toBe('Plain store notes More details');
  expect(getNotificationSummary(activeNoNotes, translate)).toBe(
    'notificationCenter.appUpdateSummary',
  );
  expect(getNotificationSummary(inactiveNoNotes, translate)).toBe('');
});
