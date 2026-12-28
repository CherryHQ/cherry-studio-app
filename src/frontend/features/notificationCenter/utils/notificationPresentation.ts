import BellRingIcon from '@cherrystudio/app-icons/icons/bell-ring';
import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import type { GlyphProps } from '@cherrystudio/ui/components';

import type { Translate } from '@/frontend/i18n';
import type { NotificationItem, NotificationSource } from '@/shared/data/api/schemas/notifications';
import { stripMarkdownFormatting } from '@/shared/utils/markdownFormatting';

type SourcePresentation = {
  icon: GlyphProps['icon'];
  tone: NonNullable<GlyphProps['tone']>;
  label: (t: Translate) => string;
  title: (item: NotificationItem, t: Translate) => string;
  defaultMarkdown: boolean;
  emptySummary: (item: NotificationItem, t: Translate) => string;
  emptyDetailBody: (item: NotificationItem, t: Translate) => string;
  collapseAllParagraphs?: boolean;
};

const SOURCE_PRESENTATIONS: Record<NotificationSource, SourcePresentation> = {
  announcement: {
    icon: BellRingIcon,
    tone: 'brand',
    label: (t) => t('notificationCenter.official'),
    title: (item) => item.title,
    defaultMarkdown: true,
    emptySummary: () => '',
    emptyDetailBody: (item) => item.body,
  },
  cloud: {
    icon: CloudIcon,
    tone: 'tagBlue',
    label: () => 'Cherry Cloud',
    title: (item) => item.title,
    defaultMarkdown: false,
    emptySummary: () => '',
    emptyDetailBody: (item) => item.body,
  },
  app_update: {
    icon: RefreshCwIcon,
    tone: 'primary',
    label: (t) => t('notificationCenter.appUpdate'),
    title: (item, t) =>
      item.version
        ? t('appUpdate.foundVersion', { version: item.version })
        : t('appUpdate.confirmTitle'),
    defaultMarkdown: false,
    emptySummary: (item, t) =>
      item.action === 'open_app_update' ? t('notificationCenter.appUpdateSummary') : '',
    emptyDetailBody: (item, t) =>
      item.action === 'open_app_update'
        ? t('notificationCenter.appUpdateSummary')
        : t('notificationCenter.appUpdateNoNotes'),
    collapseAllParagraphs: true,
  },
};

export function isMarkdownNotificationBody(item: NotificationItem): boolean {
  if (item.bodyFormat) return item.bodyFormat === 'markdown';
  return SOURCE_PRESENTATIONS[item.source].defaultMarkdown;
}

export function getNotificationSummary(item: NotificationItem, t: Translate): string {
  const presentation = SOURCE_PRESENTATIONS[item.source];
  const raw = item.body.trim();
  if (!raw) return presentation.emptySummary(item, t);
  const body = isMarkdownNotificationBody(item) ? stripMarkdownFormatting(raw) : raw;
  const excerpt = presentation.collapseAllParagraphs
    ? body.trim()
    : (body.trim().split(/\n\s*\n/, 1)[0] ?? '');
  return excerpt.replace(/\s+/g, ' ').slice(0, 240);
}

export function getNotificationPresentation(item: NotificationItem, t: Translate) {
  const presentation = SOURCE_PRESENTATIONS[item.source];
  return {
    icon: presentation.icon,
    tone: presentation.tone,
    sourceLabel: presentation.label(t),
    title: presentation.title(item, t),
    summary: getNotificationSummary(item, t),
    emptyDetailBody: presentation.emptyDetailBody(item, t),
    isMarkdown: isMarkdownNotificationBody(item),
  };
}
