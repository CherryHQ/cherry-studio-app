import BellRingIcon from '@cherrystudio/app-icons/icons/bell-ring';
import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';

import type { Translate } from '@/frontend/i18n';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';

import {
  getNotificationPresentation,
  getNotificationSummary,
  isMarkdownNotificationBody,
} from '../notificationPresentation';

const translate = ((key: string, options?: Record<string, unknown>) =>
  options && 'version' in options ? `${key}:${String(options.version)}` : key) as Translate;

function makeAppUpdate(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 'app_update:apk:1.10.0',
    source: 'app_update',
    title: 'v1.10.0',
    body: '## Highlights\n\n- **Faster** startup\n\nSecond paragraph',
    bodyFormat: 'markdown',
    createdAt: 1_700_000_000_000,
    read: false,
    action: 'open_app_update',
    actionTarget: 'apk:1.10.0',
    version: '1.10.0',
    ...overrides,
  };
}

test('resolves exhaustive presentation metadata for announcements, cloud events, and app updates', () => {
  const legacyAnnouncement: NotificationItem = {
    id: 'announcement:1:a',
    source: 'announcement',
    title: 'Maintenance',
    body: '**Planned** downtime\n\nMore info',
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
    title: '',
    body: '',
    bodyFormat: 'plain',
    actionTarget: 'google-play:20',
    version: undefined,
  });

  expect(getNotificationPresentation(legacyAnnouncement, translate)).toEqual({
    icon: BellRingIcon,
    tone: 'brand',
    sourceLabel: 'notificationCenter.official',
    title: 'Maintenance',
    summary: 'Planned downtime',
    emptyDetailBody: '**Planned** downtime\n\nMore info',
    isMarkdown: true,
  });
  expect(getNotificationPresentation(cloud, translate)).toMatchObject({
    icon: CloudIcon,
    tone: 'tagBlue',
    sourceLabel: 'Cherry Cloud',
    title: 'Plan renewed',
    summary: 'Renewed cleanly',
    isMarkdown: false,
  });
  expect(getNotificationPresentation(versioned, translate)).toMatchObject({
    icon: RefreshCwIcon,
    tone: 'primary',
    sourceLabel: 'notificationCenter.appUpdate',
    title: 'appUpdate.foundVersion:1.10.0',
    summary: 'Highlights - Faster startup Second paragraph',
    isMarkdown: true,
  });
  expect(getNotificationPresentation(playUpdate, translate)).toMatchObject({
    icon: RefreshCwIcon,
    tone: 'primary',
    sourceLabel: 'notificationCenter.appUpdate',
    title: 'appUpdate.confirmTitle',
    summary: 'notificationCenter.appUpdateSummary',
    emptyDetailBody: 'notificationCenter.appUpdateSummary',
    isMarkdown: false,
  });
});

test('reads generic bodyFormat and adapts empty app update fallback copy by actionability', () => {
  const markdownUpdate = makeAppUpdate();
  const storeUpdate = makeAppUpdate({
    body: 'Plain store notes\n\nMore details',
    bodyFormat: 'plain',
  });
  const activeNoNotes = makeAppUpdate({
    body: '   ',
    bodyFormat: 'plain',
    version: undefined,
  });
  const historicalNoNotes = makeAppUpdate({
    body: '',
    bodyFormat: 'plain',
    action: undefined,
    actionTarget: undefined,
    expiresAt: 0,
    version: undefined,
  });

  expect(isMarkdownNotificationBody(markdownUpdate)).toBe(true);
  expect(isMarkdownNotificationBody(storeUpdate)).toBe(false);
  expect(getNotificationSummary(storeUpdate, translate)).toBe('Plain store notes More details');
  expect(getNotificationSummary(activeNoNotes, translate)).toBe(
    'notificationCenter.appUpdateSummary',
  );
  expect(getNotificationSummary(historicalNoNotes, translate)).toBe('');
  expect(getNotificationPresentation(historicalNoNotes, translate).emptyDetailBody).toBe(
    'notificationCenter.appUpdateNoNotes',
  );
});
