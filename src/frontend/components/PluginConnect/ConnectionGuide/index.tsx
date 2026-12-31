import {
  Button,
  DisclosureChevron,
  DisclosureContent,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useI18n } from '@/frontend/i18n';

export function ConnectionGuide({ summary, detail }: { summary: string; detail?: string }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (!detail) return <Typography.Caption>{summary}</Typography.Caption>;

  return (
    <ContentStack>
      <Inline gap="compact" justify="between" wrap>
        <Typography.Caption fit="compress">{summary}</Typography.Caption>
        <Button
          size="inline"
          variant="link"
          accessibilityLabel={t('chat.interaction.viewDetails')}
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          testID="plugin-connection-details"
        >
          <Typography.Caption tone="link">{t('chat.interaction.viewDetails')}</Typography.Caption>
          <DisclosureChevron expanded={expanded} />
        </Button>
      </Inline>
      <DisclosureContent animateOnMount={false}>
        {expanded ? <Typography.Description>{detail}</Typography.Description> : null}
      </DisclosureContent>
    </ContentStack>
  );
}
