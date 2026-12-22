import { ContentState } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { useAccountCallback } from './useAccountCallback';

/** Handles cold starts as well as a deep link delivered alongside the live auth browser. */
export function AccountCallbackRoute() {
  const { t } = useTranslation();
  useAccountCallback();

  return (
    <ContentStack justify="center" size="fill">
      <ContentState.Loading title={t('account.returning')} />
    </ContentStack>
  );
}
