import BellRingIcon from '@cherrystudio/app-icons/icons/bell-ring';
import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import { ActivityDot, Glyph, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import type { NotificationListItem } from '@/shared/data/api/schemas/notifications';
import { stripMarkdownFormatting } from '@/shared/utils/markdownFormatting';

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
  const { t } = useTranslation();
  const official = item.source === 'announcement';
  const source = official ? t('notificationCenter.official') : 'Cherry Cloud';
  const body = official ? stripMarkdownFormatting(item.body) : item.body;
  const [intro = ''] = body.trim().split(/\n\s*\n/, 1);
  const summary = intro.replace(/\s+/g, ' ').slice(0, 240);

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
              <Glyph
                icon={official ? BellRingIcon : CloudIcon}
                size="inline"
                tone={official ? 'brand' : 'tagBlue'}
              />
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
