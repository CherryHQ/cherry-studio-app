import { Composer, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';

type ChatEmptyStateProps = {
  contentBottomInset?: number;
};

/** Empty chat surface shown until the user selects an Agent or opens a Session. */
export function ChatEmptyState({ contentBottomInset }: ChatEmptyStateProps) {
  const { t } = useI18n();

  return (
    <Composer.Clearance layout="empty" contentBottomInset={contentBottomInset}>
      <ContentStack align="center" gap="compact">
        <Typography.Heading align="center">{t('chat.newSession.title')}</Typography.Heading>
        <Typography.Compact align="center" numberOfLines={3}>
          {t('chat.newSession.description')}
        </Typography.Compact>
      </ContentStack>
    </Composer.Clearance>
  );
}
