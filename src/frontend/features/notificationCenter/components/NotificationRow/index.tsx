import BellRingIcon from '@cherrystudio/app-icons/icons/bell-ring';
import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import { ActivityDot, Glyph, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { memo } from 'react';

import { useI18n } from '@/frontend/i18n';
import { stripMarkdownFormatting } from '@/shared/utils/markdownFormatting';

import type { NotificationCenterItem } from '../../hooks/useNotifications';

type Props = {
  item: NotificationCenterItem;
  first: boolean;
  last: boolean;
  time: string;
  onOpen: (id: string) => void;
};

export const NotificationRow = memo(function NotificationRow({
  item,
  first,
  last,
  time,
  onOpen,
}: Props) {
  const { t } = useI18n();
  const source =
    item.source === 'announcement'
      ? t('notificationCenter.official')
      : item.source === 'app_update'
        ? t('notificationCenter.appUpdate')
        : 'Cherry Cloud';
  const icon =
    item.source === 'announcement'
      ? BellRingIcon
      : item.source === 'app_update'
        ? RefreshCwIcon
        : CloudIcon;
  const tone =
    item.source === 'announcement' ? 'brand' : item.source === 'app_update' ? 'primary' : 'tagBlue';
  const markdown =
    item.source === 'announcement' || (item.source === 'app_update' && item.markdown);
  const raw = item.body.trim();
  const body = raw && markdown ? stripMarkdownFormatting(raw) : raw;
  const excerpt = item.source === 'app_update' ? body : (body.split(/\n\s*\n/, 1)[0] ?? '');
  const summary = excerpt
    ? excerpt.replace(/\s+/g, ' ').slice(0, 240)
    : item.source === 'app_update' && item.action === 'open_app_update'
      ? t('notificationCenter.appUpdateSummary')
      : '';

  return (
    <Section.Slice first={first} last={last} gutter="page">
      {!first && <Section.Separator />}
      <Section.Item
        accessibilityLabel={[
          item.highlighted && t('notificationCenter.unread'),
          source,
          item.title,
          time,
          summary,
        ]
          .filter(Boolean)
          .join(', ')}
        onPress={() => onOpen(item.id)}
        showChevron={false}
        testID={`notification-${item.id}`}
        label={
          <ContentStack gap="tight">
            <Inline gap="snug">
              <Glyph icon={icon} size="inline" tone={tone} />
              <Typography.Caption fit="remaining" numberOfLines={1}>
                {source}
              </Typography.Caption>
              <Typography.Caption format="numeric">{time}</Typography.Caption>
              {item.highlighted && <ActivityDot tone="destructive" />}
            </Inline>
            <Typography.Body emphasis={item.highlighted ? 'strong' : undefined} numberOfLines={2}>
              {item.title}
            </Typography.Body>
          </ContentStack>
        }
        description={
          summary && <Typography.Description numberOfLines={2}>{summary}</Typography.Description>
        }
      />
    </Section.Slice>
  );
});
