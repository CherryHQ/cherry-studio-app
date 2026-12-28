import { ActivityDot, Glyph, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { memo } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { NotificationListItem } from '@/shared/data/api/schemas/notifications';

import { getNotificationPresentation } from '../../utils/notificationPresentation';

type Props = {
  item: NotificationListItem;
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
  const { icon, tone, sourceLabel, title, summary } = getNotificationPresentation(item, t);

  return (
    <Section.Slice first={first} last={last} gutter="page">
      {!first && <Section.Separator />}
      <Section.Item
        accessibilityLabel={[
          item.highlighted && t('notificationCenter.unread'),
          sourceLabel,
          title,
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
                {sourceLabel}
              </Typography.Caption>
              <Typography.Caption format="numeric">{time}</Typography.Caption>
              {item.highlighted && <ActivityDot tone="destructive" />}
            </Inline>
            <Typography.Body emphasis={item.highlighted ? 'strong' : undefined} numberOfLines={2}>
              {title}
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
