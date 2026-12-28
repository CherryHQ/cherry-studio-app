import type { Translate } from '@/frontend/i18n';
import type { NotificationItem } from '@/shared/data/api/schemas/notifications';
import { stripMarkdownFormatting } from '@/shared/utils/markdownFormatting';

export function getNotificationSourceLabel(item: NotificationItem, t: Translate): string {
  if (item.source === 'announcement') return t('notificationCenter.official');
  if (item.source === 'app_update') return t('notificationCenter.appUpdate');
  return 'Cherry Cloud';
}

export function getNotificationTitle(item: NotificationItem, t: Translate): string {
  if (item.source === 'app_update') {
    return item.appUpdate?.version
      ? t('appUpdate.foundVersion', { version: item.appUpdate.version })
      : t('appUpdate.confirmTitle');
  }
  return item.title;
}

export function isMarkdownNotificationBody(item: NotificationItem): boolean {
  return (
    item.source === 'announcement' ||
    (item.source === 'app_update' && item.appUpdate?.bodyFormat === 'markdown')
  );
}

export function getNotificationSummary(item: NotificationItem, t: Translate): string {
  const raw = item.body.trim();
  if (!raw) {
    return item.source === 'app_update' && item.appUpdate?.active
      ? t('notificationCenter.appUpdateSummary')
      : '';
  }
  const body = isMarkdownNotificationBody(item) ? stripMarkdownFormatting(raw) : raw;
  const excerpt =
    item.source === 'app_update' ? body.trim() : (body.trim().split(/\n\s*\n/, 1)[0] ?? '');
  return excerpt.replace(/\s+/g, ' ').slice(0, 240);
}
