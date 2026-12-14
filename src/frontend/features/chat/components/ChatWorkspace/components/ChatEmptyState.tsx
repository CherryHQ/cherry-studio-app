import { Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { ChatComposerClearance } from './ChatComposerClearance';

type ChatEmptyStateProps = {
  contentBottomInset: number;
};

/** Empty chat surface shown until the user selects an Agent or opens a Session. */
export function ChatEmptyState({ contentBottomInset }: ChatEmptyStateProps) {
  const { t } = useTranslation();

  return (
    <ChatComposerClearance
      className="flex-1 items-center justify-center px-8"
      contentBottomInset={contentBottomInset}
    >
      <ContentStack align="center" gap="compact">
        <Typography.Heading align="center">{t('chat.newSession.title')}</Typography.Heading>
        <Typography.Compact align="center" numberOfLines={3}>
          {t('chat.newSession.description')}
        </Typography.Compact>
      </ContentStack>
    </ChatComposerClearance>
  );
}
